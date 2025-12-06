/**
 * XML要素から再帰的にテキストを抽出
 * Ruby要素のベーステキストのみを取得し、Rt要素は除外
 */
export function extractTextRecursive(node: Node): string {
  let text = '';

  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];

    if (child.nodeType === 3) {
      // TEXT_NODE
      text += child.nodeValue || '';
    } else if (child.nodeType === 1) {
      // ELEMENT_NODE
      const elem = child as Element;

      if (elem.tagName === 'Ruby') {
        // Rubyのベーステキストのみ取得（Rt要素は除外）
        const baseText = elem.firstChild?.nodeValue || '';
        text += baseText;
      } else if (elem.tagName !== 'Rt') {
        // Rt以外は再帰処理
        text += extractTextRecursive(elem);
      }
    }
  }

  return text.trim();
}

/**
 * 第1条を再帰的に探索
 */
export function findArticle1(node: Element): Element | null {
  // 削除されていないArticle[@Num="1"]を直接探す
  const articles = node.getElementsByTagName('Article');
  for (let i = 0; i < articles.length; i++) {
    const article = articles[i];
    if (
      article.getAttribute('Num') === '1' &&
      article.getAttribute('Delete') !== 'true'
    ) {
      return article;
    }
  }

  // Part, Chapter, Sectionを再帰的に探索
  for (const tagName of ['Part', 'Chapter', 'Section']) {
    const containers = node.getElementsByTagName(tagName);
    for (let i = 0; i < containers.length; i++) {
      const result = findArticle1(containers[i] as Element);
      if (result) return result;
    }
  }

  return null;
}

/**
 * 第1条の本文（第1項）を抽出
 */
export function extractArticleText(article: Element): string {
  // Paragraph[@Num="1"]を取得
  const paragraphs = article.getElementsByTagName('Paragraph');
  for (let i = 0; i < paragraphs.length; i++) {
    const para = paragraphs[i];
    if (para.getAttribute('Num') === '1') {
      return extractTextRecursive(para);
    }
  }
  return '';
}

/**
 * XML要素からテキストコンテンツを取得
 */
export function getTextContent(doc: Document, tagName: string): string {
  const elements = doc.getElementsByTagName(tagName);
  return elements[0]?.textContent?.trim() || '';
}
