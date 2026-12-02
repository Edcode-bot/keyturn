// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Keyturn} from "../src/Keyturn.sol";
import {KeyturnLib} from "../src/KeyturnLib.sol";
import {FileKit} from "../test/utils/FileKit.sol";

/// @notice Live testnet demo, one step per run, each step signed by the right role's keystore.
///         Off-chain data (signed offer + ciphertext the buyer receives) is passed through demo-out/*.json,
///         standing in for the seller service that Stage 4 builds.
///
///   seller: forge script script/Demo.s.sol --sig "list()"                     --account keyturn-seller ...
///   seller: forge script script/Demo.s.sol --sig "offer(uint256,uint256)" N BAD --account keyturn-seller   (no broadcast)
///   buyer:  forge script script/Demo.s.sol --sig "pay(uint256)" N             --account keyturn-buyer ...
///   seller: forge script script/Demo.s.sol --sig "reveal(uint256,uint256)" ORDER N --account keyturn-seller ...
///   buyer:  forge script script/Demo.s.sol --sig "check(uint256,uint256)" ORDER N --account keyturn-buyer ...
///
/// Env: KEYTURN, SELLER_SECRET (bytes32, per-order keys = keccak256(secret, nonce)), BUYER (address).
contract Demo is Script {
    string constant FILE = "../demo/aevum-blocks-sample.csv";
    uint32 constant CHUNK = 1024;
    uint128 constant PRICE = 200_000; // 0.20 tUSD8
    uint128 constant BOND = 200_000;
    IERC20 constant TUSD8 = IERC20(0x456569838f1d43009A91ebA4263147Afd7233483);

    function _kt() internal view returns (Keyturn) {
        return Keyturn(vm.envAddress("KEYTURN"));
    }

    function _key(uint256 nonce) internal view returns (bytes32) {
        return keccak256(abi.encode(vm.envBytes32("SELLER_SECRET"), nonce));
    }

    function _path(uint256 nonce) internal pure returns (string memory) {
        return string.concat("demo-out/offer-", vm.toString(nonce), ".json");
    }

    /// Seller: deposit bond and list the dataset by its fingerprint.
    function list() external {
        Keyturn kt = _kt();
        bytes memory file = vm.readFileBinary(FILE);
        FileKit.Package memory pk = FileKit.build(file, CHUNK, bytes32(0), type(uint256).max);
        vm.startBroadcast();
        TUSD8.approve(address(kt), type(uint256).max);
        kt.depositBond(BOND * 2);
        uint256 id = kt.createListing(pk.contentRoot, PRICE, BOND, "keyturn://demo/aevum-blocks-sample.csv");
        vm.stopBroadcast();
        console.log("listingId", id);
        console.logBytes32(pk.contentRoot);
    }

    /// Seller (off-chain): lock the file with a fresh key for BUYER and sign the offer.
    /// badChunk < chunk count makes the seller cheat on that chunk (our own test account, our own contract).
    function offer(uint256 nonce, uint256 badChunk) external {
        (Keyturn.Offer memory o, FileKit.Package memory pk) = _build(nonce, badChunk);
        bytes memory sig = _signOffer(o);
        string memory j = "offer";
        vm.serializeBytes(j, "offer", abi.encode(o));
        vm.serializeBytes(j, "sig", sig);
        vm.serializeBytes32(j, "plainHashes", pk.plainHashes);
        string memory out = vm.serializeBytes(j, "cipher", pk.cipher);
        vm.writeJson(out, _path(nonce));
        console.log("offer written", _path(nonce));
    }

    function _build(uint256 nonce, uint256 badChunk)
        internal
        view
        returns (Keyturn.Offer memory o, FileKit.Package memory pk)
    {
        bytes32 key = _key(nonce);
        pk = FileKit.build(vm.readFileBinary(FILE), CHUNK, key, badChunk);
        o.listingId = vm.envOr("LISTING", uint256(1));
        o.contentRoot = pk.contentRoot;
        o.orderRoot = pk.orderRoot;
        o.keyCommit = keccak256(abi.encodePacked(key));
        o.buyer = vm.envAddress("BUYER");
        o.price = PRICE;
        o.chunkCount = uint32(pk.plain.length);
        o.chunkSize = CHUNK;
        o.fileLength = pk.fileLength;
        o.expiry = uint64(block.timestamp + 2 hours);
        o.nonce = nonce;
    }

    function _signOffer(Keyturn.Offer memory o) internal returns (bytes memory) {
        Keyturn kt = _kt();
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(kt.getListing(o.listingId).seller, kt.offerDigest(o));
        return abi.encodePacked(r, s, v);
    }

    /// Buyer: check the offer against the advertised fingerprint, then pay.
    function pay(uint256 nonce) external {
        Keyturn kt = _kt();
        string memory j = vm.readFile(_path(nonce));
        Keyturn.Offer memory o = abi.decode(vm.parseJsonBytes(j, ".offer"), (Keyturn.Offer));
        bytes memory sig = vm.parseJsonBytes(j, ".sig");
        _verifyBeforePay(kt, o, j);

        vm.startBroadcast();
        TUSD8.approve(address(kt), o.price);
        uint256 orderId = kt.pay(o, sig);
        vm.stopBroadcast();
        console.log("orderId", orderId);
    }

    /// Pre-payment checks the buyer app runs: content fingerprint and order root match what was sent.
    function _verifyBeforePay(Keyturn kt, Keyturn.Offer memory o, string memory j) internal view {
        bytes32[] memory ph = vm.parseJsonBytes32Array(j, ".plainHashes");
        bytes[] memory cipher = vm.parseJsonBytesArray(j, ".cipher");
        bytes32[] memory contentLeaves = new bytes32[](ph.length);
        bytes32[] memory orderLeaves = new bytes32[](ph.length);
        for (uint256 i; i < ph.length; ++i) {
            contentLeaves[i] = KeyturnLib.contentLeaf(uint32(i), ph[i]);
            orderLeaves[i] = KeyturnLib.orderLeaf(uint32(i), keccak256(cipher[i]), ph[i]);
        }
        require(FileKit.root(contentLeaves) == kt.getListing(o.listingId).contentRoot, "fingerprint mismatch");
        require(FileKit.root(orderLeaves) == o.orderRoot, "order root mismatch");
    }

    /// Seller: release the key for the order.
    function reveal(uint256 orderId, uint256 nonce) external {
        vm.startBroadcast();
        _kt().revealKey(orderId, _key(nonce));
        vm.stopBroadcast();
        console.log("key revealed for order", orderId);
    }

    /// Buyer: decrypt every chunk with the on-chain key; confirm if all match, otherwise dispute the first bad one.
    function check(uint256 orderId, uint256 nonce) external {
        Keyturn kt = _kt();
        string memory j = vm.readFile(_path(nonce));
        bytes32[] memory ph = vm.parseJsonBytes32Array(j, ".plainHashes");
        bytes[] memory cipher = vm.parseJsonBytesArray(j, ".cipher");
        bytes32 key = kt.getOrder(orderId).key;
        require(key != bytes32(0), "key not revealed yet");

        bytes32[] memory orderLeaves = new bytes32[](ph.length);
        for (uint256 i; i < ph.length; ++i) {
            orderLeaves[i] = KeyturnLib.orderLeaf(uint32(i), keccak256(cipher[i]), ph[i]);
        }
        for (uint256 i; i < ph.length; ++i) {
            if (keccak256(FileKit.crypt(cipher[i], key, uint32(i))) != ph[i]) {
                console.log("chunk does not match fingerprint -> disputing chunk", i);
                vm.startBroadcast();
                kt.dispute(orderId, uint32(i), cipher[i], ph[i], FileKit.proof(orderLeaves, i));
                vm.stopBroadcast();
                return;
            }
        }
        console.log("all chunks match -> confirming");
        vm.startBroadcast();
        kt.confirm(orderId);
        vm.stopBroadcast();
    }
}
