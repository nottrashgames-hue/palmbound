// Works around a race in Trystero 0.27: Chrome can open a data channel just before it exposes
// remoteDescription, and Trystero then drops the connection with "DTLS fingerprint missing".
// Once a channel is open the description must have been applied, so report the one being applied.
// Trystero still checks its fingerprint against the peer's signed identity.
export const makePeerConnection = (Base = globalThis.RTCPeerConnection) => class extends Base {
  #applying = null;
  #open = false;
  createDataChannel(...args) {
    const channel = super.createDataChannel(...args);
    channel.addEventListener('open', () => { this.#open = true; }, { once: true });
    return channel;
  }
  setRemoteDescription(description) {
    if (description?.type === 'answer') this.#applying = description;
    return super.setRemoteDescription(description);
  }
  get remoteDescription() { return super.remoteDescription ?? (this.#open ? this.#applying : null); }
};
