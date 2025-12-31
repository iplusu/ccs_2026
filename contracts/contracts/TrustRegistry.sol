// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Consortium-governed issuer trust registry (prototype).
contract TrustRegistry {
    enum Status { None, Active, Suspended, Revoked }

    struct KeyRecord {
        address key;
        uint64 validFrom;
        uint64 validUntil; // 0 => no expiry
        bool revoked;
        uint64 revokedAt;
    }

    struct IssuerRecord {
        bool exists;
        Status status;
        string issuerId;       // human-readable identifier (e.g., DID)
        string metadataURI;    // optional pointer
        KeyRecord[] keys;
    }

    // issuerIdHash => IssuerRecord
    mapping(bytes32 => IssuerRecord) private issuers;

    // Consortium governance
    mapping(address => bool) public isMember;
    address[] public members;
    uint256 public threshold; // approvals required

    // Proposals
    uint256 public proposalCount;
    mapping(uint256 => bytes) public proposalData;         // callData to self-call
    mapping(uint256 => address) public proposalProposer;
    mapping(uint256 => uint256) public proposalApprovals;
    mapping(uint256 => bool) public proposalExecuted;
    mapping(uint256 => mapping(address => bool)) public proposalApprovedBy;

    event ProposalCreated(uint256 indexed id, address indexed proposer, bytes callData);
    event ProposalApproved(uint256 indexed id, address indexed approver, uint256 approvals);
    event ProposalExecuted(uint256 indexed id, bool success);

    event IssuerUpserted(bytes32 indexed issuerIdHash, string issuerId, Status status, string metadataURI);
    event IssuerStatusChanged(bytes32 indexed issuerIdHash, Status status);
    event KeyAdded(bytes32 indexed issuerIdHash, address key, uint64 validFrom, uint64 validUntil);
    event KeyRevoked(bytes32 indexed issuerIdHash, address key, uint64 revokedAt);

    modifier onlyMember() {
        require(isMember[msg.sender], "not consortium member");
        _;
    }

    modifier onlySelf() {
        require(msg.sender == address(this), "only self");
        _;
    }

    constructor(address[] memory _members, uint256 _threshold) {
        require(_members.length > 0, "members empty");
        require(_threshold > 0 && _threshold <= _members.length, "bad threshold");
        for (uint256 i = 0; i < _members.length; i++) {
            address m = _members[i];
            require(m != address(0), "zero member");
            require(!isMember[m], "duplicate member");
            isMember[m] = true;
            members.push(m);
        }
        threshold = _threshold;
    }

    // ---------------- Governance ----------------

    function propose(bytes calldata callData) external onlyMember returns (uint256 id) {
        id = ++proposalCount;
        proposalData[id] = callData;
        proposalProposer[id] = msg.sender;
        // auto-approve by proposer
        proposalApprovedBy[id][msg.sender] = true;
        proposalApprovals[id] = 1;
        emit ProposalCreated(id, msg.sender, callData);
        emit ProposalApproved(id, msg.sender, 1);
    }

    function approve(uint256 id) external onlyMember {
        require(id > 0 && id <= proposalCount, "bad id");
        require(!proposalExecuted[id], "already executed");
        require(!proposalApprovedBy[id][msg.sender], "already approved");
        proposalApprovedBy[id][msg.sender] = true;
        uint256 n = ++proposalApprovals[id];
        emit ProposalApproved(id, msg.sender, n);
    }

    function execute(uint256 id) external {
        require(id > 0 && id <= proposalCount, "bad id");
        require(!proposalExecuted[id], "already executed");
        require(proposalApprovals[id] >= threshold, "insufficient approvals");
        proposalExecuted[id] = true;

        bytes memory callData = proposalData[id];
        (bool ok, ) = address(this).call(callData);
        emit ProposalExecuted(id, ok);
        require(ok, "execution failed");
    }

    // ---------------- Registry Read API ----------------

    function getIssuer(bytes32 issuerIdHash)
        external
        view
        returns (bool exists, Status status, string memory issuerId, string memory metadataURI, uint256 keyCount)
    {
        IssuerRecord storage r = issuers[issuerIdHash];
        return (r.exists, r.status, r.issuerId, r.metadataURI, r.keys.length);
    }

    function getKeyAt(bytes32 issuerIdHash, uint256 idx)
        external
        view
        returns (address key, uint64 validFrom, uint64 validUntil, bool revoked, uint64 revokedAt)
    {
        IssuerRecord storage r = issuers[issuerIdHash];
        require(idx < r.keys.length, "idx");
        KeyRecord storage k = r.keys[idx];
        return (k.key, k.validFrom, k.validUntil, k.revoked, k.revokedAt);
    }

    function isActiveIssuer(bytes32 issuerIdHash) public view returns (bool) {
        IssuerRecord storage r = issuers[issuerIdHash];
        return r.exists && r.status == Status.Active;
    }

    function isActiveKey(bytes32 issuerIdHash, address key) external view returns (bool) {
        IssuerRecord storage r = issuers[issuerIdHash];
        if (!r.exists || r.status != Status.Active) return false;
        uint64 nowTs = uint64(block.timestamp);
        for (uint256 i = 0; i < r.keys.length; i++) {
            KeyRecord storage k = r.keys[i];
            if (k.key != key) continue;
            if (k.revoked) return false;
            if (k.validFrom != 0 && nowTs < k.validFrom) return false;
            if (k.validUntil != 0 && nowTs > k.validUntil) return false;
            return true;
        }
        return false;
    }

    // ---------------- Self-call mutation API (gated by governance) ----------------

    function _upsertIssuer(bytes32 issuerIdHash, string calldata issuerId, string calldata metadataURI, Status status)
        external
        onlySelf
    {
        IssuerRecord storage r = issuers[issuerIdHash];
        r.exists = true;
        r.status = status;
        r.issuerId = issuerId;
        r.metadataURI = metadataURI;
        emit IssuerUpserted(issuerIdHash, issuerId, status, metadataURI);
    }

    function _setIssuerStatus(bytes32 issuerIdHash, Status status) external onlySelf {
        IssuerRecord storage r = issuers[issuerIdHash];
        require(r.exists, "issuer missing");
        r.status = status;
        emit IssuerStatusChanged(issuerIdHash, status);
    }

    function _addKey(bytes32 issuerIdHash, address key, uint64 validFrom, uint64 validUntil) external onlySelf {
        IssuerRecord storage r = issuers[issuerIdHash];
        require(r.exists, "issuer missing");
        r.keys.push(KeyRecord({
            key: key,
            validFrom: validFrom,
            validUntil: validUntil,
            revoked: false,
            revokedAt: 0
        }));
        emit KeyAdded(issuerIdHash, key, validFrom, validUntil);
    }

    function _revokeKey(bytes32 issuerIdHash, address key, uint64 revokedAt) external onlySelf {
        IssuerRecord storage r = issuers[issuerIdHash];
        require(r.exists, "issuer missing");
        for (uint256 i = 0; i < r.keys.length; i++) {
            if (r.keys[i].key == key) {
                r.keys[i].revoked = true;
                r.keys[i].revokedAt = revokedAt;
                emit KeyRevoked(issuerIdHash, key, revokedAt);
                return;
            }
        }
        revert("key not found");
    }
}
