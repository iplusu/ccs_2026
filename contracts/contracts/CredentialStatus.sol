// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ITrustRegistry {
    function isActiveKey(bytes32 issuerIdHash, address key) external view returns (bool);
}

/// @notice Simple on-chain revocation list keyed by credential hash (prototype).
contract CredentialStatus {
    address public registry;
    bytes32 public issuerIdHash;

    mapping(bytes32 => bool) private revoked;

    event Revoked(bytes32 indexed credHash, address indexed by);

    constructor(address registry_, bytes32 issuerIdHash_) {
        registry = registry_;
        issuerIdHash = issuerIdHash_;
    }

    function revoke(bytes32 credHash) external {
        require(ITrustRegistry(registry).isActiveKey(issuerIdHash, msg.sender), "not active issuer key");
        revoked[credHash] = true;
        emit Revoked(credHash, msg.sender);
    }

    function isRevoked(bytes32 credHash) external view returns (bool) {
        return revoked[credHash];
    }
}
