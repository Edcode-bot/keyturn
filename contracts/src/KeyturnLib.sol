// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title KeyturnLib — hash-only primitives shared by the contract and the off-chain SDK.
/// @notice Everything here uses keccak256 only (no signatures), so the delivery guarantee rests on
///         hash functions alone.
///
///  Cipher (per order, per chunk):
///    keystream block j of chunk i = keccak256(key ‖ uint32(i) ‖ uint32(j))   (40-byte preimage)
///    cipherChunk_i = plainChunk_i XOR keystream_i   (same length as the plaintext chunk)
///
///  Merkle trees (binary, leaves padded with bytes32(0) to the next power of two):
///    content leaf  = keccak256(0x00 ‖ uint32(i) ‖ plainHash_i)
///    order leaf    = keccak256(0x00 ‖ uint32(i) ‖ keccak256(cipherChunk_i) ‖ plainHash_i)
///    inner node    = keccak256(0x01 ‖ left ‖ right)
///  Proofs are ordered bottom-up; bit k of the index says whether the node is a right child at level k.
library KeyturnLib {
    error BadProofLength();

    /// @dev Decrypts `cipherChunk` (chunk number `index`) with `key` and returns keccak256(plaintext).
    function decryptHash(bytes calldata cipherChunk, bytes32 key, uint32 index)
        internal
        pure
        returns (bytes32 plainHash)
    {
        uint256 len = cipherChunk.length;
        bytes memory out = new bytes(len); // allocation is rounded up to whole words
        uint256 words = (len + 31) >> 5;
        assembly {
            let dst := add(out, 0x20)
            let src := cipherChunk.offset
            for { let j := 0 } lt(j, words) { j := add(j, 1) } {
                // keystream block = keccak256(key ‖ uint32 index ‖ uint32 j) in scratch space
                mstore(0x00, key)
                mstore(0x20, or(shl(224, index), shl(192, j)))
                let ks := keccak256(0x00, 0x28)
                let off := shl(5, j)
                // Bytes past `len` may hold unrelated calldata; they are never hashed.
                mstore(add(dst, off), xor(calldataload(add(src, off)), ks))
            }
        }
        plainHash = keccak256(out);
    }

    function orderLeaf(uint32 index, bytes32 cipherHash, bytes32 plainHash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x00), index, cipherHash, plainHash));
    }

    function contentLeaf(uint32 index, bytes32 plainHash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x00), index, plainHash));
    }

    function node(bytes32 left, bytes32 right) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x01), left, right));
    }

    /// @dev Tree depth for `count` leaves: smallest d with 2^d >= count.
    function depth(uint256 count) internal pure returns (uint256 d) {
        while ((uint256(1) << d) < count) d++;
    }

    /// @dev Verifies `leaf` sits at `index` in a tree of `count` leaves with the given root.
    ///      The proof must have exactly depth(count) elements.
    function verify(bytes32 root, bytes32 leaf, uint256 index, uint256 count, bytes32[] calldata proof)
        internal
        pure
        returns (bool)
    {
        if (proof.length != depth(count)) revert BadProofLength();
        bytes32 h = leaf;
        for (uint256 k; k < proof.length; ++k) {
            h = ((index >> k) & 1) == 0 ? node(h, proof[k]) : node(proof[k], h);
        }
        return h == root;
    }
}
