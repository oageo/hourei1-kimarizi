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

    // LawIDは属性から取得し、属性がない場合はファイル名（拡張子なし）で代用する
    // （e-GovからダウンロードしたXMLでは、ファイル名がLawIDであることが多い）
    const lawElement = doc.getElementsByTagName('Law')[0];
    const lawIdAttr = lawElement?.getAttribute('LawID') || '';
    const lawIdFromFile = path.basename(filePath, path.extname(filePath));
    const lawId = lawIdAttr || lawIdFromFile;

    if (!lawId || !lawNum || !lawTitle) {
      console.error(`[parse-xml] ⚠️  必要情報不足: ${filePath} (lawId:${!!lawId}, lawNum:${!!lawNum}, lawTitle:${!!lawTitle})`);
      return null;
    }

    // 第1条（Article[@Num="1"]）を本則から探す
    const mainProvision = doc.getElementsByTagName('MainProvision')[0];
    if (!mainProvision) {
      console.error(`[parse-xml] ⚠️  MainProvision が見つかりません: ${filePath}`);
      return null;
    }

    const totalArticles = doc.getElementsByTagName('Article').length;

    let article1 = findArticle1(mainProvision);
    let article1Text = '';

    if (article1) {
      article1Text = extractArticleText(article1);
    } else {
      // 第1条がない法令はarticle1Textを空のまま返し、呼び出し側で「第1条なし」に分類する
      if (totalArticles === 0) {
        console.error(`[parse-xml] ℹ️  Article要素が存在しません（第1条なしとして分類）: ${filePath}`);
        article1Text = '';
      } else {
        console.error(`[parse-xml] ℹ️  第1条が見つかりません（Article要素はあるが、第1条がないか削除済み）: ${filePath}`);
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


