#!/usr/bin/env bash
set -euo pipefail

NODE_ID="${NODE_ID:-1}"
DATADIR="/data/node${NODE_ID}"
KEYFILE="/opt/chain/keys/node${NODE_ID}.pk"
PASSWORD_FILE="/data/password.txt"

mkdir -p "${DATADIR}"
echo -n "password" > "${PASSWORD_FILE}"

# Import deterministic key into geth keystore if missing
if [ ! -d "${DATADIR}/keystore" ] || [ -z "$(ls -A "${DATADIR}/keystore" 2>/dev/null || true)" ]; then
  geth --datadir "${DATADIR}" init /opt/chain/genesis.json
  geth --datadir "${DATADIR}" account import --password "${PASSWORD_FILE}" "${KEYFILE}"
fi

# Discover the first keystore address
#COINBASE=$(ls "${DATADIR}/keystore" | head -n 1 | sed -E 's/^UTC--[^-]+--//g' | tr 'A-Z' 'a-z')
# Note: geth stores accounts as hex address without 0x prefix
#COINBASE="0x${COINBASE}"

# Discover the first keystore address (file name looks like UTC--...--<address>)
#KSFILE=$(ls -1 "${DATADIR}/keystore" | head -n 1)
#ADDRHEX=$(echo "${KSFILE}" | sed 's/.*--//')
#COINBASE="0x${ADDRHEX}"

COINBASE=$(ls "${DATADIR}/keystore" | head -n 1 | awk -F'--' '{print $NF}' | tr 'A-Z' 'a-z')
COINBASE="0x${COINBASE}"


# COINBASE should already be derived from keystore (and must be a real 0x address)
MINE_ARGS="--mine --miner.etherbase ${COINBASE} --unlock ${COINBASE} --password /data/password.txt --allow-insecure-unlock"

# Node1 exposes RPC/WS; others do not need host ports
# Node1 exposes RPC/WS; others do not need host ports
HTTP_ARGS=""
WS_ARGS=""
BOOTNODE_ARGS=""
if [ "${NODE_ID}" = "1" ]; then
  HTTP_ARGS="--http --http.addr 0.0.0.0 --http.port 8545 --http.api eth,net,web3,personal,txpool,clique --http.corsdomain=* --http.vhosts=*"
  WS_ARGS="--ws --ws.addr 0.0.0.0 --ws.port 8546 --ws.api eth,net,web3,clique,txpool,personal --ws.origins=*"
else
  # Enable HTTP for node2/node3 on the Docker network (no need to publish host ports)
  HTTP_ARGS="--http --http.addr 0.0.0.0 --http.port 8545 --http.api eth,net,web3,personal,txpool,clique --http.corsdomain=* --http.vhosts=*"
  WS_ARGS="--ws --ws.addr 0.0.0.0 --ws.port 8546 --ws.api eth,net,web3,clique,txpool,personal --ws.origins=*"

  BOOTNODE_URL="enode://8318535b54105d4a7aae60c08fc45f9687181b4fdfc625bd1a753fa7397fed753547f11ca8696646f2f3acb08e31016afac23e630c5d11f59f61fef57b0d2aa5@chain-node1:30303"
  BOOTNODE_ARGS="--bootnodes ${BOOTNODE_URL}"
fi

# Start
exec geth \
  --nodekey "${KEYFILE}" \
  --datadir "${DATADIR}" \
  --networkid 1337 \
  --syncmode full \
  --mine \
  --miner.etherbase "${COINBASE}" \
  --unlock "${COINBASE}" \
  --password "${PASSWORD_FILE}" \
  --allow-insecure-unlock \
  --ipcdisable \
  --port $((30302 + NODE_ID)) \
  ${HTTP_ARGS} \
  ${WS_ARGS} \
  ${MINE_ARGS} \
  ${BOOTNODE_ARGS} \
  --verbosity 3

