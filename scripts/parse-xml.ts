import { DOMParser } from '@xmldom/xmldom';
import fs from 'fs';
import path from 'path';
import { findArticle1, extractArticleText, extractTextRecursive, getTextContent } from './utils/xml-utils';

export interface LawData {
  lawId: string;
  lawNum: string;
  lawTitle: string;
  article1Text: string;
}

export function parseXmlFile(filePath: string): LawData | null {
  try {
    const xmlContent = fs.readFileSync(filePath, 'utf-8');
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlContent, 'text/xml');

    // 法令情報を取得
    const lawNum = getTextContent(doc, 'LawNum');
    const lawTitle = getTextContent(doc, 'LawTitle');

    // LawIDは属性から取得。e-GovからダウンロードしたXMLではファイル名がlawIdであることが多いので
    // 属性に存在しない場合はファイル名（拡張子なし）をfallbackとして使う。
    const lawElement = doc.getElementsByTagName('Law')[0];
    const lawIdAttr = lawElement?.getAttribute('LawID') || '';
    const lawIdFromFile = path.basename(filePath, path.extname(filePath));
    const lawId = lawIdAttr || lawIdFromFile;

    if (!lawId || !lawNum || !lawTitle) {
      console.error(`[parse-xml] ⚠️  必要情報不足: ${filePath} (lawId:${!!lawId}, lawNum:${!!lawNum}, lawTitle:${!!lawTitle})`);
      return null;
    }

    // 第1条を再帰的に探索
    const mainProvision = doc.getElementsByTagName('MainProvision')[0];
    if (!mainProvision) {
      console.error(`[parse-xml] ⚠️  MainProvision が見つかりません: ${filePath}`);
      return null;
    }

    // ドキュメント内にArticle要素が存在するかを確認
    const totalArticles = doc.getElementsByTagName('Article').length;

    // 第1条（Article[@Num="1"]）を探す
    let article1 = findArticle1(mainProvision);
    let article1Text = '';

    if (article1) {
      article1Text = extractArticleText(article1);
    } else {
      // Article要素が一切存在しないなら、この法令は「条が無く項のみ」のケースとみなし、第1条無しとして扱う
      if (totalArticles === 0) {
        console.error(`[parse-xml] ℹ️  Article要素が存在しません（第1条無しとして分類）: ${filePath}`);
        // article1Textを空にして、上位処理で「第1条なし」に分類されるようにする
        article1Text = '';
      } else {
        // Article要素は存在するが第1条が見つからない（削除されている等）の場合も第1条無しと扱う
        console.error(`[parse-xml] ℹ️  第1条が見つかりません（Article要素あり／しかしNum=1が存在しないまたは削除）: ${filePath}`);
        article1Text = '';
      }
    }

    return {
      lawId,
      lawNum,
      lawTitle,
      article1Text
    };
  } catch (error) {
    console.error(`⚠️  XMLパースエラー: ${filePath}`, error);
    return null;
  }
}

export function getAllXmlFiles(dir: string): string[] {
  const files: string[] = [];

  function traverse(currentDir: string) {
    if (!fs.existsSync(currentDir)) {
      return;
    }

    const items = fs.readdirSync(currentDir);

    for (const item of items) {
      const fullPath = path.join(currentDir, item);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory()) {
        traverse(fullPath);
      } else if (path.extname(item) === '.xml') {
        files.push(fullPath);
      }
    }
  }

  traverse(dir);
  return files;
}


