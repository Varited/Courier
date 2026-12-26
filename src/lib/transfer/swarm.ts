/**
 * Peer-assisted chunk exchange coordinator (BitTorrent-style rarest-first)
 * for bulk sends to multiple recipients. Recipients download from the sender
 * AND exchange verified chunks with each other, slashing sender upload load.
 */

export interface SwarmPeerPlan {
  chunkIndex: number;
  sourcePeerId: string;
  isSenderFallback: boolean;
}

export interface SwarmStats {
  swarmId: string;
  totalChunks: number;
  peerCount: number;
  senderChunksServed: number;
  peerChunksServed: number;
  uploadOffloadRatio: number;
  completionByPeer: Record<string, number>;
}

export type SwarmControlMessage =
  | { type: 'swarm:bitfield'; swarmId: string; peerId: string; chunks: number[] }
  | { type: 'swarm:have'; swarmId: string; peerId: string; chunkIndex: number }
  | { type: 'swarm:request'; swarmId: string; fromPeerId: string; chunkIndex: number }
  | { type: 'swarm:piece'; swarmId: string; fromPeerId: string; chunkIndex: number; data: Uint8Array };

export class SwarmCoordinator {
  readonly swarmId: string;
  readonly senderId: string;
  readonly totalChunks: number;

  private readonly availability = new Map<string, Set<number>>();
  private senderServed = 0;
  private peerServed = 0;

  constructor(swarmId: string, senderId: string, totalChunks: number, recipientIds: string[] = []) {
    this.swarmId = swarmId;
    this.senderId = senderId;
    this.totalChunks = totalChunks;
    const all = new Set<number>();
    for (let i = 0; i < totalChunks; i += 1) all.add(i);
    this.availability.set(senderId, all);
    for (const id of recipientIds) {
      if (!this.availability.has(id)) this.availability.set(id, new Set());
    }
  }

  registerPeer(peerId: string): void {
    if (!this.availability.has(peerId)) {
      this.availability.set(peerId, new Set());
    }
  }

  markHave(peerId: string, chunkIndex: number): void {
    if (chunkIndex < 0 || chunkIndex >= this.totalChunks) return;
    let set = this.availability.get(peerId);
    if (!set) {
      set = new Set();
      this.availability.set(peerId, set);
    }
    set.add(chunkIndex);
  }

  handleBitfield(peerId: string, chunks: number[]): void {
    for (const index of chunks) {
      this.markHave(peerId, index);
    }
  }

  /** Records who served a chunk so upload offload metrics stay accurate. */
  recordServed(sourcePeerId: string, recipientPeerId: string, chunkIndex: number): void {
    if (sourcePeerId === this.senderId) this.senderServed += 1;
    else this.peerServed += 1;
    this.markHave(recipientPeerId, chunkIndex);
  }

  hasComplete(peerId: string): boolean {
    const owned = this.availability.get(peerId);
    return owned ? owned.size === this.totalChunks : false;
  }

  /**
   * Picks the next chunk for `recipientId` using **rarest-first** selection,
   * strongly preferring **other recipients** over the sender whenever a peer
   * already holds that chunk (reducing sender upload load dramatically).
   */
  pickNextChunk(
    recipientId: string,
    inFlight: ReadonlySet<number> = new Set(),
  ): SwarmPeerPlan | null {
    const owned = this.availability.get(recipientId) ?? new Set<number>();
    let bestPeerPlan: SwarmPeerPlan | null = null;
    let bestPeerRarity = Infinity;
    let bestSenderPlan: SwarmPeerPlan | null = null;
    let bestSenderRarity = Infinity;

    for (let chunk = 0; chunk < this.totalChunks; chunk += 1) {
      if (owned.has(chunk) || inFlight.has(chunk)) continue;
      const peerHolders: string[] = [];
      for (const [peerId, set] of this.availability.entries()) {
        if (peerId === recipientId || peerId === this.senderId) continue;
        if (set.has(chunk)) peerHolders.push(peerId);
      }
      if (peerHolders.length > 0) {
        const rarity = peerHolders.length;
        if (rarity < bestPeerRarity) {
          bestPeerRarity = rarity;
          // Spread load across peer holders deterministically by chunk index.
          const holder = peerHolders[chunk % peerHolders.length];
          bestPeerPlan = {
            chunkIndex: chunk,
            sourcePeerId: holder,
            isSenderFallback: false,
          };
        }
      } else if (this.availability.get(this.senderId)?.has(chunk)) {
        // Count rarity (0 non-sender holders) — seed distinct chunks first so peers
        // immediately have unique chunks to trade with each other!
        const rarity = (chunk + recipientId.charCodeAt(0)) % Math.max(1, this.totalChunks);
        if (rarity < bestSenderRarity) {
          bestSenderRarity = rarity;
          bestSenderPlan = {
            chunkIndex: chunk,
            sourcePeerId: this.senderId,
            isSenderFallback: true,
          };
        }
      }
    }

    return bestPeerPlan ?? bestSenderPlan;
  }

  getStats(): SwarmStats {
    const totalServed = this.senderServed + this.peerServed;
    const completionByPeer: Record<string, number> = {};
    for (const [peerId, set] of this.availability.entries()) {
      if (peerId === this.senderId) continue;
      completionByPeer[peerId] =
        this.totalChunks > 0 ? Math.round((set.size / this.totalChunks) * 100) : 100;
    }
    return {
      swarmId: this.swarmId,
      totalChunks: this.totalChunks,
      peerCount: Math.max(0, this.availability.size - 1),
      senderChunksServed: this.senderServed,
      peerChunksServed: this.peerServed,
      uploadOffloadRatio: totalServed > 0 ? this.peerServed / totalServed : 0,
      completionByPeer,
    };
  }
}
