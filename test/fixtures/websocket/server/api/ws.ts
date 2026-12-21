export default defineWebSocketHandler({
  upgrade: authenticateUpgrade,
  open(peer) {
    peer.send(JSON.stringify(peer.context.auth ?? null))
  },
})
