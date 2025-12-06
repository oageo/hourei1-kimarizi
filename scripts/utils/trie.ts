export interface TrieNode {
  children: Map<string, TrieNode>;
  lawIds: Set<string>;
}

export class Trie {
  root: TrieNode;
  private segmenter: Intl.Segmenter;

  constructor() {
    this.root = { children: new Map(), lawIds: new Set() };
    this.segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
  }

  /**
   * テキストを書記素クラスタの配列に分割
   */
  private toGraphemes(text: string): string[] {
    return [...this.segmenter.segment(text)].map(s => s.segment);
  }

  /**
   * 法令テキストをTrie木に挿入
   */
  insert(text: string, lawId: string): void {
    const graphemes = this.toGraphemes(text);
    let node = this.root;

    for (const grapheme of graphemes) {
      if (!node.children.has(grapheme)) {
        node.children.set(grapheme, {
          children: new Map(),
          lawIds: new Set()
        });
      }
      node = node.children.get(grapheme)!;
      node.lawIds.add(lawId);
    }
  }

  /**
   * 決まり字を計算（書記素クラスタ単位）
   */
  findKimariji(text: string, lawId: string): string {
    const graphemes = this.toGraphemes(text);
    let node = this.root;
    let kimarijiGraphemes: string[] = [];

    for (const grapheme of graphemes) {
      kimarijiGraphemes.push(grapheme);
      node = node.children.get(grapheme)!;

      // この接頭辞を持つのが自分だけなら決まり字確定
      if (node.lawIds.size === 1 && node.lawIds.has(lawId)) {
        return kimarijiGraphemes.join('');
      }
    }

    // 全文一致する法令がある場合は全文が決まり字
    return text;
  }

  /**
   * 決まり字の長さを書記素クラスタ単位で計算
   */
  getKimarijiLength(kimariji: string): number {
    return this.toGraphemes(kimariji).length;
  }
}
