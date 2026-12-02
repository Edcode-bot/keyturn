// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Keyturn} from "../../src/Keyturn.sol";
import {KeyturnReceipt} from "../../src/KeyturnReceipt.sol";
import {FileKit} from "../utils/FileKit.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function decimals() external view returns (uint8);
}

/// @notice Runs Keyturn against the REAL tUSD8 on a local fork of Aevum testnet (nothing is broadcast).
///         Run with: RUN_FORK=1 forge test --match-path test/fork/* -vv
contract KeyturnForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    bytes32 constant RECEIVE_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    uint128 constant PRICE = 100_000; // 0.10 tUSD8

    Keyturn kt;
    KeyturnReceipt receipt;
    address seller;
    uint256 sellerPk;
    address buyer;
    uint256 buyerPk;
    bytes file;
    uint256 listingId;
    bool forkOff;

    function setUp() public {
        if (!vm.envOr("RUN_FORK", false)) {
            forkOff = true;
            return;
        }
        vm.createSelectFork("aevum");
        (seller, sellerPk) = makeAddrAndKey("fork-seller");
        (buyer, buyerPk) = makeAddrAndKey("fork-buyer");

        receipt = new KeyturnReceipt();
        kt = new Keyturn(IERC20(address(TUSD8)), receipt, 5 minutes, 5 minutes, 10 minutes, 100, makeAddr("treasury"));
        receipt.bind(address(kt));

        deal(address(TUSD8), seller, 1e6);
        deal(address(TUSD8), buyer, 1e6);

        for (uint256 i; i < 40; ++i) file = bytes.concat(file, keccak256(abi.encode("fork file", i)));

        FileKit.Package memory pk = FileKit.build(file, 1024, bytes32(0), type(uint256).max);
        vm.startPrank(seller);
        TUSD8.approve(address(kt), type(uint256).max);
        listingId = kt.createListing(pk.contentRoot, PRICE, PRICE, "fork");
        kt.depositBond(PRICE * 2);
        vm.stopPrank();
    }

    function _offer(FileKit.Package memory pk, uint256 nonce) internal view returns (Keyturn.Offer memory o) {
        o = Keyturn.Offer(
            listingId,
            pk.contentRoot,
            pk.orderRoot,
            keccak256(abi.encodePacked(pk.key)),
            buyer,
            PRICE,
            uint32(pk.plain.length),
            1024,
            pk.fileLength,
            uint64(block.timestamp + 1 hours),
            nonce
        );
    }

    function _sign(Keyturn.Offer memory o) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sellerPk, kt.offerDigest(o));
        return abi.encodePacked(r, s, v);
    }

    function test_fork_tokenFactsMatchConfig() public {
        if (forkOff) return;
        assertEq(block.chainid, 44005);
        assertEq(TUSD8.decimals(), 6);
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("tUSD8"),
                keccak256("2"),
                block.chainid,
                address(TUSD8)
            )
        );
        assertEq(TUSD8.DOMAIN_SEPARATOR(), expected);
    }

    function test_fork_honestSale_gaslessPayment() public {
        if (forkOff) return;
        FileKit.Package memory pk = FileKit.build(file, 1024, keccak256("fork-k1"), type(uint256).max);
        Keyturn.Offer memory o = _offer(pk, 1);
        bytes memory sig = _sign(o);

        Keyturn.AuthSig memory a;
        a.validBefore = block.timestamp + 1 hours;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                TUSD8.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(RECEIVE_TYPEHASH, buyer, address(kt), PRICE, 0, a.validBefore, kt.offerDigest(o)))
            )
        );
        (a.v, a.r, a.s) = vm.sign(buyerPk, digest);

        vm.prank(makeAddr("relayer"));
        uint256 id = kt.payWithAuthorization(o, sig, a);
        kt.revealKey(id, pk.key);
        vm.prank(buyer);
        kt.confirm(id);
        assertEq(uint8(kt.getOrder(id).state), uint8(Keyturn.State.Completed));
        assertEq(receipt.ownerOf(id), buyer);
    }

    function test_fork_cheatingSellerSlashed() public {
        if (forkOff) return;
        FileKit.Package memory pk = FileKit.build(file, 1024, keccak256("fork-k2"), 0);
        Keyturn.Offer memory o = _offer(pk, 2);
        bytes memory sig = _sign(o);
        vm.startPrank(buyer);
        TUSD8.approve(address(kt), PRICE);
        uint256 before = TUSD8.balanceOf(buyer);
        uint256 id = kt.pay(o, sig);
        vm.stopPrank();

        kt.revealKey(id, pk.key);
        bytes32[] memory pr = FileKit.proof(pk.orderLeaves, 0);
        vm.prank(buyer);
        kt.dispute(id, 0, pk.cipher[0], pk.plainHashes[0], pr);
        assertEq(TUSD8.balanceOf(buyer), before + PRICE); // paid PRICE, got PRICE + bond back
    }
}
