export interface SearchEntry {
  depth: number;
  score: number[];
  bound: "exact" | "lower" | "upper";
  move: string;
}

interface RecordEntry {
  generation: number;
  move: string;
  result?: SearchEntry;
}

/** Uma instância por partida e vaga. Não retém tabuleiros nem históricos. */
export class BotMemory {
  private context = "";
  private generation = 0;
  private entries = new Map<string, RecordEntry>();
  private characters = 0;

  get size() { return this.entries.size; }

  // A imagem só circula entre os workers locais desta vaga.
  snapshot() {
    return { context: this.context, entries: new Map(this.entries) };
  }

  absorb(image: ReturnType<BotMemory["snapshot"]>) {
    if (!image.entries.size) return;
    const table = this.begin(image.context);
    for (const [key, value] of image.entries) table.remember(key, value.move, value.result);
  }

  begin(context: string) {
    if (context !== this.context) {
      this.entries.clear();
      this.characters = 0;
      this.context = context;
    }
    const generation = ++this.generation;
    const stats = { scores: 0, hints: 0 };
    return {
      stats,
      previous: (position: string) => {
        const found = this.entries.get(position);
        return found && found.generation !== generation ? found : undefined;
      },
      remember: (position: string, move: string, result?: SearchEntry) => {
        if (position.length > 8192) return;
        const previous = this.entries.get(position);
        if (previous) {
          if (previous.result && result && previous.result.depth > result.depth) return;
          this.entries.delete(position);
          this.characters -= position.length;
        }
        this.entries.set(position, { generation, move, result });
        this.characters += position.length;
        // Limite também as chaves de partidas com muitas peças.
        while (this.entries.size > 4096 || this.characters > 2_000_000) {
          const oldest = this.entries.keys().next().value!;
          this.entries.delete(oldest);
          this.characters -= oldest.length;
        }
      },
    };
  }
}
