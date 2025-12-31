FROM ethereum/client-go:v1.13.15

RUN apk add --no-cache bash jq openssl

WORKDIR /opt/chain
COPY genesis.json /opt/chain/genesis.json
COPY keys /opt/chain/keys
COPY entrypoint.sh /opt/chain/entrypoint.sh
RUN chmod +x /opt/chain/entrypoint.sh

EXPOSE 8545 8546 30303
ENTRYPOINT ["/opt/chain/entrypoint.sh"]
