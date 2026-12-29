/**
 * パトリシア木（Radix Tree）実装
 * 共通接頭辞を圧縮して保存するため、通常のトライ木より省メモリ
 */

export interface PatriciaNode {
  // エッジラベル（このノードまでの文字列の一部）
  edgeLabel: string;
  // このノードを通る法令ID
  lawIds: Set<string>;
  // 子ノード（キーは子のedgeLabelの最初の文字）
  children: Map<string, PatriciaNode>;
}

export class PatriciaTrie {
  root: PatriciaNode;

  constructor() {
    this.root = {
      edgeLabel: '',
      lawIds: new Set(),
      children: new Map()
    };
  }

  /**
   * テキストをコードポイント単位の文字配列に分割
   */
  private toGraphemes(text: string): string[] {
    return Array.from(text);
  }

  /**
   * 2つの配列の共通接頭辞の長さを返す
   */
  private commonPrefixLength(arr1: string[], arr2: string[]): number {
    let i = 0;
    while (i < arr1.length && i < arr2.length && arr1[i] === arr2[i]) {
      i++;
    }
    return i;
  }

  /**
   * 法令テキストをパトリシア木に挿入
   */
  insert(text: string, lawId: string): void {
    const graphemes = this.toGraphemes(text);
    this.insertRecursive(this.root, graphemes, lawId, 0);
  }

  private insertRecursive(
    node: PatriciaNode,
    graphemes: string[],
    lawId: string,
    depth: number
  ): void {
    // このノードにlawIdを追加
    node.lawIds.add(lawId);

    // 残りの文字列がない場合は終了
    if (depth >= graphemes.length) {
      return;
    }

    const firstChar = graphemes[depth];
    const remainingGraphemes = graphemes.slice(depth);

    // 既存の子ノードを探す
    if (node.children.has(firstChar)) {
      const child = node.children.get(firstChar)!;
      const childLabel = this.toGraphemes(child.edgeLabel);
      const commonLen = this.commonPrefixLength(remainingGraphemes, childLabel);

      if (commonLen === childLabel.length) {
        // 既存のエッジラベル全体が一致 → 再帰的に挿入
        this.insertRecursive(child, graphemes, lawId, depth + commonLen);
      } else {
        // エッジラベルの一部のみ一致 → ノードを分割
        this.splitNode(node, child, firstChar, commonLen, remainingGraphemes, graphemes, lawId, depth);
      }
    } else {
      // 新しい子ノードを作成
      const newNode: PatriciaNode = {
        edgeLabel: remainingGraphemes.join(''),
        lawIds: new Set([lawId]),
        children: new Map()
      };
      node.children.set(firstChar, newNode);
    }
  }

  /**
   * ノードを分割（エッジラベルの一部のみが一致する場合）
   */
  private splitNode(
    parent: PatriciaNode,
    child: PatriciaNode,
    firstChar: string,
    commonLen: number,
    remainingGraphemes: string[],
    fullGraphemes: string[],
    lawId: string,
    depth: number
  ): void {
    const childLabel = this.toGraphemes(child.edgeLabel);
    const commonPrefix = childLabel.slice(0, commonLen).join('');
    const childRest = childLabel.slice(commonLen).join('');
    const newRest = remainingGraphemes.slice(commonLen).join('');

    // 中間ノードを作成（共通接頭辞部分）
    const intermediateNode: PatriciaNode = {
      edgeLabel: commonPrefix,
      lawIds: new Set(child.lawIds),
      children: new Map()
    };

    // 既存の子ノードを更新（共通接頭辞以降）
    child.edgeLabel = childRest;
    if (childRest.length > 0) {
      const childFirstChar = this.toGraphemes(childRest)[0];
      intermediateNode.children.set(childFirstChar, child);
    }

    // 新しいパスを追加
    if (newRest.length > 0) {
      const newNode: PatriciaNode = {
        edgeLabel: newRest,
        lawIds: new Set([lawId]),
        children: new Map()
      };
      const newFirstChar = this.toGraphemes(newRest)[0];
      intermediateNode.children.set(newFirstChar, newNode);
    }

    // 中間ノードにlawIdを追加
    intermediateNode.lawIds.add(lawId);

    // 親ノードの参照を更新
    parent.children.set(firstChar, intermediateNode);
  }

  /**
   * 決まり字を計算（コードポイント単位）
   */
  findKimariji(text: string, lawId: string): string {
    const graphemes = this.toGraphemes(text);
    return this.findKimarijiRecursive(this.root, graphemes, lawId, 0);
  }

  private findKimarijiRecursive(
    node: PatriciaNode,
    graphemes: string[],
    lawId: string,
    depth: number
  ): string {
    // このノードで一意なら、現在の深さまでが決まり字
    if (node.lawIds.size === 1 && node.lawIds.has(lawId)) {
      return graphemes.slice(0, depth).join('');
    }

    // 残りの文字列がない場合は全文
    if (depth >= graphemes.length) {
      return graphemes.join('');
    }

    const firstChar = graphemes[depth];
    if (!node.children.has(firstChar)) {
      // 子ノードがない場合は全文
      return graphemes.join('');
    }

    const child = node.children.get(firstChar)!;

    // この先が自分だけなら、枝の1文字目で区別できる（エッジラベル全体は不要）
    if (child.lawIds.size === 1 && child.lawIds.has(lawId)) {
      return graphemes.slice(0, depth + 1).join('');
    }

    const childLabel = this.toGraphemes(child.edgeLabel);

    // エッジラベルをたどる
    return this.findKimarijiRecursive(child, graphemes, lawId, depth + childLabel.length);
  }

  /**
   * 決まり字の長さをコードポイント単位で計算
   */
  getKimarijiLength(kimariji: string): number {
    return this.toGraphemes(kimariji).length;
  }

  /**
   * デバッグ用：ツリー構造を表示
   */
  printTree(node: PatriciaNode = this.root, indent: string = ''): void {
    console.log(`${indent}[${node.edgeLabel}] (${node.lawIds.size} laws)`);
    for (const [key, child] of node.children.entries()) {
      this.printTree(child, indent + '  ');
    }
  }

  /**
   * メモリ使用量を概算（デバッグ用）
   */
  estimateMemoryUsage(): { nodeCount: number; totalEdgeLabelChars: number } {
    let nodeCount = 0;
    let totalEdgeLabelChars = 0;

    const traverse = (node: PatriciaNode) => {
      nodeCount++;
      totalEdgeLabelChars += node.edgeLabel.length;
      for (const child of node.children.values()) {
        traverse(child);
      }
    };

    traverse(this.root);
    return { nodeCount, totalEdgeLabelChars };
  }
}
