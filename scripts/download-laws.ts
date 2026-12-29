import https from 'https';
import type { IncomingMessage } from 'http';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { createWriteStream } from 'fs';
import unzipper from 'unzipper';

const BULK_DOWNLOAD_URL = 'https://laws.e-gov.go.jp/bulkdownload';
const OUTPUT_DIR = './laws-xml';
const MAX_ATTEMPTS = 4;
const RETRY_BASE_DELAY_MS = 10_000;
const IDLE_TIMEOUT_MS = 60_000;
const EXTRACT_CONCURRENCY = 8;

let progressInterval: NodeJS.Timeout | null = null;
let currentOperation = '';
let downloadedBytes = 0;
let totalBytes = 0;

function startProgressReporting(operation: string): void {
  currentOperation = operation;

  // 3秒ごとに進捗を標準エラー出力に表示
  progressInterval = setInterval(() => {
    const progress = totalBytes > 0
      ? `(${(downloadedBytes / 1024 / 1024).toFixed(2)}MB / ${(totalBytes / 1024 / 1024).toFixed(2)}MB - ${((downloadedBytes / totalBytes) * 100).toFixed(1)}%)`
      : `(${(downloadedBytes / 1024 / 1024).toFixed(2)}MB)`;

    console.error(`[進捗] ${currentOperation} ${progress}`);
  }, 3000);
}

function stopProgressReporting(): void {
  if (progressInterval) {
    clearInterval(progressInterval);
    progressInterval = null;
  }
}

async function downloadAllLaws(): Promise<void> {
  console.log('📥 全法令データをダウンロード中...');

  try {
    // 出力ディレクトリ作成
    if (!fs.existsSync(OUTPUT_DIR)) {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    }

    // 既存のXMLファイルを削除
    if (fs.existsSync(OUTPUT_DIR)) {
      console.log('🗑️  既存のXMLファイルを削除中...');
      const files = fs.readdirSync(OUTPUT_DIR, { recursive: true, withFileTypes: true });
      for (const file of files) {
        if (file.isFile() && file.name.endsWith('.xml')) {
          const filePath = path.join(file.parentPath, file.name);
          fs.unlinkSync(filePath);
        }
      }
    }

    // 全法令データ（XMLのみ）をダウンロード
    const downloadUrl = `${BULK_DOWNLOAD_URL}?file_section=1&only_xml_flag=true`;
    const zipPath = path.join(OUTPUT_DIR, 'all-laws.zip');

    console.log('🌐 ダウンロード先:', downloadUrl);

    const directory = await downloadZipWithRetry(downloadUrl, zipPath);
    console.log('✅ ダウンロード完了');

    // ZIPを展開
    console.log('📦 ZIPファイルを展開中...');
    await extractZip(directory, OUTPUT_DIR);

    // ZIPファイルを削除
    console.log('🗑️  ZIPファイルを削除中...');
    fs.unlinkSync(zipPath);

    console.log('✅ 展開完了');

    // XMLファイル数をカウント
    const xmlFiles = countXmlFiles(OUTPUT_DIR);
    const expectedXmlFiles = directory.files.filter((file) => file.path.endsWith('.xml')).length;
    if (xmlFiles === 0 || xmlFiles !== expectedXmlFiles) {
      throw new Error(`XMLファイル数が一致しません（期待: ${expectedXmlFiles}件, 実際: ${xmlFiles}件）`);
    }
    console.log(`📊 ${xmlFiles}件のXMLファイルを取得しました`);

  } catch (error) {
    stopProgressReporting();
    throw error;
  }
}

function countXmlFiles(dir: string): number {
  let count = 0;

  function traverse(currentDir: string) {
    if (!fs.existsSync(currentDir)) return;

    const items = fs.readdirSync(currentDir);
    for (const item of items) {
      const fullPath = path.join(currentDir, item);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory()) {
        traverse(fullPath);
      } else if (path.extname(item) === '.xml') {
        count++;
      }
    }
  }

  traverse(dir);
  return count;
}

/**
 * ZIPをダウンロードし、壊れていないことを確認する。失敗時は間隔を空けて再試行する。
 * e-GovはContent-Lengthを返さないため、ZIP末尾の目次が読めるかどうかで途中切れを検知する。
 */
async function downloadZipWithRetry(url: string, zipPath: string): Promise<unzipper.CentralDirectory> {
  for (let attempt = 1; ; attempt++) {
    try {
      await downloadFile(url, zipPath);
      return await unzipper.Open.file(zipPath);
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error;

      const delay = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
      console.error(`⚠️  ダウンロード失敗 (${attempt}/${MAX_ATTEMPTS}回目)。${delay / 1000}秒後に再試行します:`, error);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

async function downloadFile(url: string, outputPath: string): Promise<void> {
  downloadedBytes = 0;
  totalBytes = 0;

  console.error('[開始] ダウンロード開始...');
  const response = await openDownload(url);

  // Content-Lengthからファイルサイズを取得
  const contentLength = response.headers['content-length'];
  if (contentLength) {
    totalBytes = parseInt(contentLength, 10);
    console.log(`📦 ファイルサイズ: ${(totalBytes / 1024 / 1024).toFixed(2)}MB`);
  }

  // ダウンロード進捗を追跡
  response.on('data', (chunk) => {
    downloadedBytes += chunk.length;
  });

  startProgressReporting('ダウンロード中');
  try {
    await pipeline(response, createWriteStream(outputPath));
  } finally {
    stopProgressReporting();
  }
  console.error('[完了] ダウンロード完了');
}

function openDownload(url: string, redirectsLeft = 5): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      const { statusCode = 0, statusMessage, headers } = response;

      // リダイレクト処理
      if (statusCode >= 300 && statusCode < 400 && headers.location && redirectsLeft > 0) {
        const redirectUrl = new URL(headers.location, url).toString();
        console.log(`🔄 リダイレクト: ${redirectUrl}`);
        response.resume();
        openDownload(redirectUrl, redirectsLeft - 1).then(resolve, reject);
        return;
      }

      if (statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${statusCode}: ${statusMessage}`));
        return;
      }

      resolve(response);
    });

    // 通信が止まったまま待ち続けないよう、無通信が続いたら切断する
    request.setTimeout(IDLE_TIMEOUT_MS, () => {
      request.destroy(new Error(`${IDLE_TIMEOUT_MS / 1000}秒間応答がありませんでした`));
    });
    request.on('error', reject);
  });
}

async function extractZip(directory: unzipper.CentralDirectory, outputDir: string): Promise<void> {
  console.error(`[開始] ZIP展開開始... (${directory.files.length}エントリ)`);

  // extract()は全ファイルの書き込み完了を待ち、途中のエラーもrejectする
  await directory.extract({ path: outputDir, concurrency: EXTRACT_CONCURRENCY });

  console.error('[完了] ZIP展開完了');
}

// 実行
downloadAllLaws().catch((error) => {
  stopProgressReporting();
  console.error('❌ エラーが発生しました:', error);
  process.exit(1);
});
