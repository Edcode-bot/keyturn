// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {KeyturnLib} from "./KeyturnLib.sol";
import {KeyturnReceipt} from "./KeyturnReceipt.sol";

/// @dev EIP-3009 receive-side function (USDC-style), supported by tUSD8.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title Keyturn — a stablecoin checkout for digital goods where delivery is proven, not judged.
/// @notice Flow: LOCK (listing + bond) → INSPECT (off-chain samples) → PAY → key revealed → checking
///         window → seller paid. If the decrypted file does not match its advertised fingerprint, the buyer
///         submits one bad chunk; this contract decrypts and checks it itself, then refunds the buyer and
///         pays them the seller's bond. No arbiter, no admin.
/// @dev Dispute design is a simplified variant of FairSwap (Dziembowski, Eckey, Faust, CCS 2018).
///      Hackathon code, unaudited.
contract Keyturn is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ─────────────────────────────── Types ───────────────────────────────

    enum State {
        None,
        Paid, // buyer paid, waiting for the key
        Revealed, // key public, checking window running
        Completed, // seller paid
        Refunded, // seller never revealed; buyer refunded
        Slashed // seller caught cheating; buyer refunded + bond
    }

    struct Listing {
        address seller;
        bytes32 contentRoot; // Merkle root of the plaintext chunk hashes: the product's fingerprint
        uint128 price; // in token units (tUSD8: 6 decimals)
        uint128 bond; // seller deposit locked per open order; >= price
        bool active;
        string metadataURI;
    }

    /// @notice Signed by the seller off-chain for one specific buyer and one fresh key.
    struct Offer {
        uint256 listingId;
        bytes32 contentRoot;
        bytes32 orderRoot; // Merkle root of order leaves (index, hash(cipherChunk), plainHash)
        bytes32 keyCommit; // keccak256(key)
        address buyer;
        uint256 price;
        uint32 chunkCount;
        uint32 chunkSize;
        uint64 fileLength;
        uint64 expiry;
        uint256 nonce;
    }

    struct Order {
        uint256 listingId;
        address buyer;
        address seller;
        uint128 price;
        uint128 bond;
        bytes32 contentRoot;
        bytes32 orderRoot;
        bytes32 keyCommit;
        bytes32 key;
        uint32 chunkCount;
        uint64 revealDeadline;
        uint64 disputeDeadline;
        uint256 mandateId; // 0 = paid directly by the buyer
        State state;
        bool rated;
    }

    struct SellerBond {
        uint128 total;
        uint128 locked; // backing open orders
        uint128 pending; // requested for withdrawal
        uint64 unlockAt;
    }

    /// @notice A spending mandate: an owner lets an agent key buy on their behalf, within limits.
    struct Mandate {
        address owner;
        address agent;
        uint128 maxPerOrder;
        uint128 dailyCap;
        uint128 spentInWindow;
        uint64 windowStart;
        uint64 expiry;
        bool sellerRestricted;
        bool revoked;
    }

    struct PermitSig {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    struct AuthSig {
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    // ───────────────────────────── Constants ─────────────────────────────

    bytes32 public constant OFFER_TYPEHASH = keccak256(
        "Offer(uint256 listingId,bytes32 contentRoot,bytes32 orderRoot,bytes32 keyCommit,address buyer,uint256 price,uint32 chunkCount,uint32 chunkSize,uint64 fileLength,uint64 expiry,uint256 nonce)"
    );
    uint32 public constant MAX_CHUNK_SIZE = 1024;
    uint16 public constant MAX_FEE_BPS = 500; // 5%

    IERC20 public immutable token;
    KeyturnReceipt public immutable receipt;
    uint64 public immutable revealWindow; // seconds the seller has to reveal the key after payment
    uint64 public immutable disputeWindow; // checking window after the key is revealed
    uint64 public immutable bondCooldown; // delay before a bond withdrawal can be completed
    uint16 public immutable feeBps; // protocol fee on successful sales
    address public immutable feeRecipient;

    // ─────────────────────────────── Storage ───────────────────────────────

    uint256 public listingCount;
    uint256 public orderCount;
    uint256 public mandateCount;

    mapping(uint256 => Listing) public listings;
    mapping(uint256 => Order) internal orders;
    mapping(address => SellerBond) public bonds;
    mapping(address => mapping(uint256 => bool)) public nonceUsed; // seller => nonce => used
    mapping(uint256 => Mandate) internal mandates;
    mapping(uint256 => mapping(address => bool)) public mandateSellerAllowed;
    mapping(address => uint256) public balances; // owner funds that mandates spend from
    mapping(bytes32 => uint256) public ratingSum; // contentRoot => sum of 1..5 scores
    mapping(bytes32 => uint256) public ratingCount;

    // ─────────────────────────────── Events ───────────────────────────────

    event ListingCreated(uint256 indexed listingId, address indexed seller, bytes32 indexed contentRoot, uint256 price, uint256 bond, string metadataURI);
    event ListingUpdated(uint256 indexed listingId, uint256 price, uint256 bond, bool active, string metadataURI);
    event BondDeposited(address indexed seller, uint256 amount);
    event BondWithdrawalRequested(address indexed seller, uint256 amount, uint256 unlockAt);
    event BondWithdrawalCancelled(address indexed seller);
    event BondWithdrawn(address indexed seller, uint256 amount);
    event OrderPaid(uint256 indexed orderId, uint256 indexed listingId, address indexed buyer, address seller, uint256 price, uint256 mandateId, uint256 revealDeadline);
    event KeyRevealed(uint256 indexed orderId, bytes32 key, uint256 disputeDeadline);
    event OrderCompleted(uint256 indexed orderId, uint256 sellerAmount, uint256 fee);
    event OrderRefunded(uint256 indexed orderId, uint256 amount);
    event SellerSlashed(uint256 indexed orderId, address indexed seller, uint256 chunkIndex, uint256 refund, uint256 bond);
    event Deposited(address indexed owner, uint256 amount);
    event Withdrawn(address indexed owner, uint256 amount);
    event MandateCreated(uint256 indexed mandateId, address indexed owner, address indexed agent, uint256 maxPerOrder, uint256 dailyCap, uint256 expiry);
    event MandateRevoked(uint256 indexed mandateId);
    event Rated(uint256 indexed orderId, bytes32 indexed contentRoot, uint8 score);

    // ─────────────────────────────── Errors ───────────────────────────────

    error InvalidParams();
    error NotSeller();
    error ListingInactive();
    error OfferMismatch();
    error OfferExpired();
    error NonceUsed();
    error BadSignature();
    error NotBuyer();
    error InsufficientBond();
    error WrongState();
    error TooEarly();
    error TooLate();
    error WrongKey();
    error BadProof();
    error NotMisbehaviour();
    error NotAuthorized();
    error MandateInactive();
    error OverPerOrderLimit();
    error OverDailyCap();
    error SellerNotAllowed();
    error InsufficientBalance();
    error AlreadyRated();

    constructor(
        IERC20 token_,
        KeyturnReceipt receipt_,
        uint64 revealWindow_,
        uint64 disputeWindow_,
        uint64 bondCooldown_,
        uint16 feeBps_,
        address feeRecipient_
    ) EIP712("Keyturn", "1") {
        if (revealWindow_ == 0 || disputeWindow_ == 0 || feeBps_ > MAX_FEE_BPS) revert InvalidParams();
        if (feeBps_ > 0 && feeRecipient_ == address(0)) revert InvalidParams();
        token = token_;
        receipt = receipt_;
        revealWindow = revealWindow_;
        disputeWindow = disputeWindow_;
        bondCooldown = bondCooldown_;
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
    }

    // ───────────────────────────── 1. LOCK: sellers ─────────────────────────────

    function createListing(bytes32 contentRoot, uint128 price, uint128 bond, string calldata metadataURI)
        external
        returns (uint256 listingId)
    {
        if (contentRoot == bytes32(0) || price == 0 || bond < price) revert InvalidParams();
        listingId = ++listingCount;
        listings[listingId] = Listing(msg.sender, contentRoot, price, bond, true, metadataURI);
        emit ListingCreated(listingId, msg.sender, contentRoot, price, bond, metadataURI);
    }

    /// @notice Change price, bond or visibility. The fingerprint (contentRoot) can never change.
    function updateListing(uint256 listingId, uint128 price, uint128 bond, bool active, string calldata metadataURI)
        external
    {
        Listing storage l = listings[listingId];
        if (l.seller != msg.sender) revert NotSeller();
        if (price == 0 || bond < price) revert InvalidParams();
        l.price = price;
        l.bond = bond;
        l.active = active;
        l.metadataURI = metadataURI;
        emit ListingUpdated(listingId, price, bond, active, metadataURI);
    }

    function depositBond(uint128 amount) external nonReentrant {
        bonds[msg.sender].total += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit BondDeposited(msg.sender, amount);
    }

    /// @notice Start withdrawing free (unlocked) bond. The amount stops backing new orders immediately and
    ///         can be collected after the cooldown. Bond locked by open orders can never be withdrawn.
    function requestBondWithdrawal(uint128 amount) external {
        SellerBond storage b = bonds[msg.sender];
        if (amount == 0 || amount > freeBond(msg.sender)) revert InsufficientBond();
        b.pending += amount;
        b.unlockAt = uint64(block.timestamp) + bondCooldown;
        emit BondWithdrawalRequested(msg.sender, amount, b.unlockAt);
    }

    function cancelBondWithdrawal() external {
        bonds[msg.sender].pending = 0;
        emit BondWithdrawalCancelled(msg.sender);
    }

    function withdrawBond() external nonReentrant {
        SellerBond storage b = bonds[msg.sender];
        uint128 amount = b.pending;
        if (amount == 0) revert InsufficientBond();
        if (block.timestamp < b.unlockAt) revert TooEarly();
        b.pending = 0;
        b.total -= amount;
        token.safeTransfer(msg.sender, amount);
        emit BondWithdrawn(msg.sender, amount);
    }

    function freeBond(address seller) public view returns (uint256) {
        SellerBond storage b = bonds[seller];
        return uint256(b.total) - b.locked - b.pending;
    }

    // ───────────────────────────── 3. PAY: buyers ─────────────────────────────

    /// @notice Pay with a prior `approve`. Caller must be the offer's buyer.
    function pay(Offer calldata offer, bytes calldata sellerSig) external nonReentrant returns (uint256 orderId) {
        if (msg.sender != offer.buyer) revert NotBuyer();
        orderId = _openOrder(offer, sellerSig, 0);
        token.safeTransferFrom(offer.buyer, address(this), offer.price);
    }

    /// @notice Pay with an EIP-2612 permit (one transaction, no separate approve).
    function payWithPermit(Offer calldata offer, bytes calldata sellerSig, PermitSig calldata p)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        if (msg.sender != offer.buyer) revert NotBuyer();
        // A front-run permit must not block the purchase: ignore failure, transferFrom checks allowance.
        try IERC20Permit(address(token)).permit(offer.buyer, address(this), offer.price, p.deadline, p.v, p.r, p.s) {}
            catch {}
        orderId = _openOrder(offer, sellerSig, 0);
        token.safeTransferFrom(offer.buyer, address(this), offer.price);
    }

    /// @notice Gasless pay: the buyer signs an EIP-3009 authorization; anyone (a relayer) submits it.
    /// @dev The authorization nonce must equal the offer's EIP-712 digest, so the signature can only ever
    ///      fund this exact offer.
    function payWithAuthorization(Offer calldata offer, bytes calldata sellerSig, AuthSig calldata a)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        bytes32 digest = offerDigest(offer);
        orderId = _openOrder(offer, sellerSig, 0);
        IERC3009(address(token)).receiveWithAuthorization(
            offer.buyer, address(this), offer.price, a.validAfter, a.validBefore, digest, a.v, a.r, a.s
        );
    }

    // ───────────────────────────── Key release & payout ─────────────────────────────

    /// @notice Publish the order key. Anyone holding the key may submit it (e.g. the seller's relayer).
    function revealKey(uint256 orderId, bytes32 key) external {
        Order storage o = orders[orderId];
        if (o.state != State.Paid) revert WrongState();
        if (block.timestamp > o.revealDeadline) revert TooLate();
        if (keccak256(abi.encodePacked(key)) != o.keyCommit) revert WrongKey();
        o.key = key;
        o.state = State.Revealed;
        o.disputeDeadline = uint64(block.timestamp) + disputeWindow;
        emit KeyRevealed(orderId, key, o.disputeDeadline);
    }

    /// @notice Buyer (or mandate owner) accepts early; the seller is paid now.
    function confirm(uint256 orderId) external nonReentrant {
        Order storage o = orders[orderId];
        if (o.state != State.Revealed) revert WrongState();
        if (!_isBuyerSide(o, msg.sender)) revert NotAuthorized();
        _complete(orderId, o);
    }

    /// @notice After the checking window, anyone can release payment to the seller.
    function finalize(uint256 orderId) external nonReentrant {
        Order storage o = orders[orderId];
        if (o.state != State.Revealed) revert WrongState();
        if (block.timestamp <= o.disputeDeadline) revert TooEarly();
        _complete(orderId, o);
    }

    /// @notice No key by the deadline: anyone can trigger the refund; money goes back to the buyer side.
    function refundIfNoReveal(uint256 orderId) external nonReentrant {
        Order storage o = orders[orderId];
        if (o.state != State.Paid) revert WrongState();
        if (block.timestamp <= o.revealDeadline) revert TooEarly();
        o.state = State.Refunded;
        bonds[o.seller].locked -= o.bond;
        _payBuyerSide(o, o.price);
        emit OrderRefunded(orderId, o.price);
    }

    // ───────────────────────────── 4. CHEAT AND LOSE ─────────────────────────────

    /// @notice Prove the seller cheated: chunk `index` decrypts to something whose hash is not the
    ///         advertised `plainHash`. The contract checks the chunk belongs to the signed orderRoot, decrypts
    ///         it with the revealed key, and compares. A false claim reverts.
    function dispute(
        uint256 orderId,
        uint32 index,
        bytes calldata cipherChunk,
        bytes32 plainHash,
        bytes32[] calldata proof
    ) external nonReentrant {
        Order storage o = orders[orderId];
        if (o.state != State.Revealed) revert WrongState();
        if (!_isBuyerSide(o, msg.sender)) revert NotAuthorized();
        if (block.timestamp > o.disputeDeadline) revert TooLate();
        if (index >= o.chunkCount || cipherChunk.length == 0 || cipherChunk.length > MAX_CHUNK_SIZE) {
            revert BadProof();
        }

        bytes32 leaf = KeyturnLib.orderLeaf(index, keccak256(cipherChunk), plainHash);
        if (!KeyturnLib.verify(o.orderRoot, leaf, index, o.chunkCount, proof)) revert BadProof();
        if (KeyturnLib.decryptHash(cipherChunk, o.key, index) == plainHash) revert NotMisbehaviour();

        o.state = State.Slashed;
        SellerBond storage b = bonds[o.seller];
        b.locked -= o.bond;
        b.total -= o.bond;
        _payBuyerSide(o, uint256(o.price) + o.bond);
        emit SellerSlashed(orderId, o.seller, index, o.price, o.bond);
    }

    // ───────────────────────────── Agent mandates ─────────────────────────────

    function deposit(uint256 amount) external nonReentrant {
        balances[msg.sender] += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(msg.sender, amount);
    }

    /// @notice Owner withdraws their balance. Agents can never call this for an owner.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount > balances[msg.sender]) revert InsufficientBalance();
        balances[msg.sender] -= amount;
        token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice Grant `agent` the right to buy from the caller's balance within limits.
    /// @param allowedSellers empty = any seller.
    function createMandate(
        address agent,
        uint128 maxPerOrder,
        uint128 dailyCap,
        uint64 expiry,
        address[] calldata allowedSellers
    ) external returns (uint256 mandateId) {
        if (agent == address(0) || agent == msg.sender || maxPerOrder == 0 || dailyCap < maxPerOrder) {
            revert InvalidParams();
        }
        if (expiry <= block.timestamp) revert InvalidParams();
        mandateId = ++mandateCount;
        mandates[mandateId] = Mandate({
            owner: msg.sender,
            agent: agent,
            maxPerOrder: maxPerOrder,
            dailyCap: dailyCap,
            spentInWindow: 0,
            windowStart: uint64(block.timestamp),
            expiry: expiry,
            sellerRestricted: allowedSellers.length > 0,
            revoked: false
        });
        for (uint256 i; i < allowedSellers.length; ++i) {
            mandateSellerAllowed[mandateId][allowedSellers[i]] = true;
        }
        emit MandateCreated(mandateId, msg.sender, agent, maxPerOrder, dailyCap, expiry);
    }

    /// @notice Instantly cancel an agent's mandate. Orders already paid still refund to the owner.
    function revokeMandate(uint256 mandateId) external {
        Mandate storage m = mandates[mandateId];
        if (m.owner != msg.sender) revert NotAuthorized();
        m.revoked = true;
        emit MandateRevoked(mandateId);
    }

    /// @notice Agent buys using its owner's balance. Every limit is enforced here, on-chain, so no
    ///         instruction an agent reads (e.g. a prompt injection in a listing) can exceed them.
    function payFromMandate(uint256 mandateId, Offer calldata offer, bytes calldata sellerSig)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        Mandate storage m = mandates[mandateId];
        if (msg.sender != m.agent || offer.buyer != m.agent) revert NotAuthorized();
        if (m.revoked || block.timestamp >= m.expiry) revert MandateInactive();
        if (offer.price > m.maxPerOrder) revert OverPerOrderLimit();

        if (block.timestamp >= uint256(m.windowStart) + 1 days) {
            m.windowStart = uint64(block.timestamp);
            m.spentInWindow = 0;
        }
        if (uint256(m.spentInWindow) + offer.price > m.dailyCap) revert OverDailyCap();
        if (m.sellerRestricted && !mandateSellerAllowed[mandateId][listings[offer.listingId].seller]) {
            revert SellerNotAllowed();
        }
        if (balances[m.owner] < offer.price) revert InsufficientBalance();

        m.spentInWindow += uint128(offer.price);
        balances[m.owner] -= offer.price;
        orderId = _openOrder(offer, sellerSig, mandateId);
    }

    // ───────────────────────────── Ratings ─────────────────────────────

    /// @notice Buyers of completed orders may rate the file once (1–5).
    function rate(uint256 orderId, uint8 score) external {
        Order storage o = orders[orderId];
        if (o.state != State.Completed) revert WrongState();
        if (!_isBuyerSide(o, msg.sender)) revert NotAuthorized();
        if (o.rated) revert AlreadyRated();
        if (score == 0 || score > 5) revert InvalidParams();
        o.rated = true;
        ratingSum[o.contentRoot] += score;
        ratingCount[o.contentRoot] += 1;
        emit Rated(orderId, o.contentRoot, score);
    }

    // ───────────────────────────── Views ─────────────────────────────

    function offerDigest(Offer calldata o) public view returns (bytes32) {
        // Offer has only static fields, so abi.encode(typehash, offer) equals encoding each field in
        // order — exactly the EIP-712 struct hash — without exhausting the stack.
        return _hashTypedDataV4(keccak256(abi.encode(OFFER_TYPEHASH, o)));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function getOrder(uint256 orderId) external view returns (Order memory) {
        return orders[orderId];
    }

    function getMandate(uint256 mandateId) external view returns (Mandate memory) {
        return mandates[mandateId];
    }

    function getListing(uint256 listingId) external view returns (Listing memory) {
        return listings[listingId];
    }

    // ───────────────────────────── Internals ─────────────────────────────

    function _openOrder(Offer calldata offer, bytes calldata sellerSig, uint256 mandateId)
        internal
        returns (uint256 orderId)
    {
        Listing storage l = listings[offer.listingId];
        if (!l.active) revert ListingInactive();
        if (offer.contentRoot != l.contentRoot || offer.price != l.price) revert OfferMismatch();
        if (block.timestamp > offer.expiry) revert OfferExpired();
        if (
            offer.buyer == address(0) || offer.keyCommit == bytes32(0) || offer.orderRoot == bytes32(0)
                || offer.chunkCount == 0 || offer.chunkSize == 0 || offer.chunkSize > MAX_CHUNK_SIZE
                || offer.fileLength <= uint64(offer.chunkCount - 1) * offer.chunkSize
                || offer.fileLength > uint64(offer.chunkCount) * offer.chunkSize
        ) revert OfferMismatch();

        address seller = l.seller;
        if (nonceUsed[seller][offer.nonce]) revert NonceUsed();
        if (!SignatureChecker.isValidSignatureNow(seller, offerDigest(offer), sellerSig)) revert BadSignature();
        nonceUsed[seller][offer.nonce] = true;

        uint128 bond = l.bond;
        if (freeBond(seller) < bond) revert InsufficientBond();
        bonds[seller].locked += bond;

        orderId = ++orderCount;
        Order storage o = orders[orderId];
        o.listingId = offer.listingId;
        o.buyer = offer.buyer;
        o.seller = seller;
        o.price = uint128(offer.price);
        o.bond = bond;
        o.contentRoot = offer.contentRoot;
        o.orderRoot = offer.orderRoot;
        o.keyCommit = offer.keyCommit;
        o.chunkCount = offer.chunkCount;
        o.revealDeadline = uint64(block.timestamp) + revealWindow;
        o.mandateId = mandateId;
        o.state = State.Paid;

        emit OrderPaid(orderId, offer.listingId, offer.buyer, seller, offer.price, mandateId, o.revealDeadline);
    }

    function _complete(uint256 orderId, Order storage o) internal {
        o.state = State.Completed;
        bonds[o.seller].locked -= o.bond;
        uint256 fee = (uint256(o.price) * feeBps) / 10_000;
        uint256 sellerAmount = o.price - fee;
        address holder = o.mandateId == 0 ? o.buyer : mandates[o.mandateId].owner;

        token.safeTransfer(o.seller, sellerAmount);
        if (fee > 0) token.safeTransfer(feeRecipient, fee);
        receipt.mint(holder, orderId, o.listingId, o.contentRoot, o.price);
        emit OrderCompleted(orderId, sellerAmount, fee);
    }

    /// @dev Direct purchases pay the buyer's wallet; mandate purchases credit the owner's balance.
    function _payBuyerSide(Order storage o, uint256 amount) internal {
        if (o.mandateId == 0) {
            token.safeTransfer(o.buyer, amount);
        } else {
            balances[mandates[o.mandateId].owner] += amount;
        }
    }

    function _isBuyerSide(Order storage o, address who) internal view returns (bool) {
        return who == o.buyer || (o.mandateId != 0 && who == mandates[o.mandateId].owner);
    }
}
