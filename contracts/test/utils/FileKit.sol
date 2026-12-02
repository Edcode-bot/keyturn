// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Test-side re-implementation of the off-chain seller/buyer work (the TypeScript SDK does the
///         same in production): chunk a file, encrypt per order, build content and order Merkle trees.
library FileKit {
    struct Package {
        bytes[] plain;
        bytes[] cipher;
        bytes32[] plainHashes;
        bytes32[] contentLeaves;
        bytes32[] orderLeaves;
        bytes32 contentRoot;
        bytes32 orderRoot;
        bytes32 key;
        uint32 chunkSize;
        uint64 fileLength;
    }

    function chunk(bytes memory file, uint32 size) internal pure returns (bytes[] memory out) {
        uint256 n = (file.length + size - 1) / size;
        out = new bytes[](n);
        for (uint256 i; i < n; ++i) {
            uint256 start = i * size;
            uint256 end = start + size > file.length ? file.length : start + size;
            bytes memory c = new bytes(end - start);
            for (uint256 b; b < c.length; ++b) c[b] = file[start + b];
            out[i] = c;
        }
    }

    function crypt(bytes memory data, bytes32 key, uint32 index) internal pure returns (bytes memory out) {
        out = new bytes(data.length);
        for (uint256 b; b < data.length; ++b) {
            bytes32 ks = keccak256(abi.encodePacked(key, index, uint32(b / 32)));
            out[b] = data[b] ^ ks[b % 32];
        }
    }

    function node(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x01), a, b));
    }

    function padded(bytes32[] memory leaves) internal pure returns (bytes32[] memory p) {
        uint256 n = 1;
        while (n < leaves.length) n <<= 1;
        p = new bytes32[](n);
        for (uint256 i; i < leaves.length; ++i) p[i] = leaves[i];
    }

    function root(bytes32[] memory leaves) internal pure returns (bytes32) {
        bytes32[] memory level = padded(leaves);
        while (level.length > 1) {
            bytes32[] memory next = new bytes32[](level.length / 2);
            for (uint256 i; i < next.length; ++i) next[i] = node(level[2 * i], level[2 * i + 1]);
            level = next;
        }
        return level[0];
    }

    function proof(bytes32[] memory leaves, uint256 index) internal pure returns (bytes32[] memory pr) {
        bytes32[] memory level = padded(leaves);
        uint256 d;
        while ((uint256(1) << d) < level.length) d++;
        pr = new bytes32[](d);
        for (uint256 k; k < d; ++k) {
            pr[k] = level[index ^ 1];
            bytes32[] memory next = new bytes32[](level.length / 2);
            for (uint256 i; i < next.length; ++i) next[i] = node(level[2 * i], level[2 * i + 1]);
            level = next;
            index >>= 1;
        }
    }

    /// @param badChunk if < chunk count, the seller cheats: that chunk's ciphertext encrypts garbage
    ///        while the leaf still claims the honest plaintext hash.
    function build(bytes memory file, uint32 size, bytes32 key, uint256 badChunk)
        internal
        pure
        returns (Package memory pk)
    {
        pk.plain = chunk(file, size);
        uint256 n = pk.plain.length;
        pk.cipher = new bytes[](n);
        pk.plainHashes = new bytes32[](n);
        pk.contentLeaves = new bytes32[](n);
        pk.orderLeaves = new bytes32[](n);
        pk.key = key;
        pk.chunkSize = size;
        pk.fileLength = uint64(file.length);
        for (uint256 i; i < n; ++i) {
            bytes32 ph = keccak256(pk.plain[i]);
            pk.plainHashes[i] = ph;
            bytes memory toEncrypt = pk.plain[i];
            if (i == badChunk) {
                toEncrypt = new bytes(pk.plain[i].length); // zeros instead of the real content
            }
            pk.cipher[i] = crypt(toEncrypt, key, uint32(i));
            pk.contentLeaves[i] = keccak256(abi.encodePacked(bytes1(0x00), uint32(i), ph));
            pk.orderLeaves[i] = keccak256(abi.encodePacked(bytes1(0x00), uint32(i), keccak256(pk.cipher[i]), ph));
        }
        pk.contentRoot = root(pk.contentLeaves);
        pk.orderRoot = root(pk.orderLeaves);
    }
}
