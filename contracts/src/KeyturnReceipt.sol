// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title KeyturnReceipt — a non-transferable proof of purchase ("licence") for each completed sale.
/// @notice Token ID = Keyturn order ID. Only the bound Keyturn contract can mint. Tokens cannot be
///         transferred: a receipt proves that this address bought the file with this fingerprint.
contract KeyturnReceipt is ERC721 {
    struct Info {
        uint256 listingId;
        bytes32 contentRoot;
        uint128 price;
        uint64 purchasedAt;
    }

    address public immutable deployer;
    address public keyturn;
    mapping(uint256 => Info) public info;
    /// @notice holder => contentRoot => owns a receipt for it
    mapping(address => mapping(bytes32 => bool)) public holds;

    error AlreadyBound();
    error NotKeyturn();
    error NonTransferable();

    constructor() ERC721("Keyturn Receipt", "KTR") {
        deployer = msg.sender;
    }

    /// @notice One-time link to the Keyturn contract (called by the deployer right after deployment).
    function bind(address keyturn_) external {
        if (msg.sender != deployer || keyturn != address(0)) revert AlreadyBound();
        keyturn = keyturn_;
    }

    function mint(address to, uint256 orderId, uint256 listingId, bytes32 contentRoot, uint128 price) external {
        if (msg.sender != keyturn) revert NotKeyturn();
        info[orderId] = Info(listingId, contentRoot, price, uint64(block.timestamp));
        holds[to][contentRoot] = true;
        _mint(to, orderId);
    }

    /// @dev Block every transfer except minting.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = super._update(to, tokenId, auth);
        if (from != address(0)) revert NonTransferable();
    }
}
