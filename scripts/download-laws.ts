import https from 'https';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { createWriteStream, createReadStream } from 'fs';
import unzipper from 'unzipper';

const BULK_DOWNLOAD_URL = 'https://laws.e-gov.go.jp/bulkdownload';
const OUTPUT_DIR = './laws-xml';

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
          const filePath = path.join(file.path, file.name);
          fs.unlinkSync(filePath);
        }
      }
    }

    // 全法令データ（XMLのみ）をダウンロード
    const downloadUrl = `${BULK_DOWNLOAD_URL}?file_section=1&only_xml_flag=true`;
    const zipPath = path.join(OUTPUT_DIR, 'all-laws.zip');

    console.log('🌐 ダウンロード先:', downloadUrl);

    await downloadFile(downloadUrl, zipPath);
    console.log('✅ ダウンロード完了');

    // ZIPを展開
    console.log('📦 ZIPファイルを展開中...');
    await extractZip(zipPath, OUTPUT_DIR);

    // ZIPファイルを削除
    console.log('🗑️  ZIPファイルを削除中...');
    fs.unlinkSync(zipPath);

    console.log('✅ 展開完了');

    // XMLファイル数をカウント
    const xmlFiles = countXmlFiles(OUTPUT_DIR);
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

async function downloadFile(url: string, outputPath: string): Promise<void> {
  downloadedBytes = 0;
  totalBytes = 0;

  return new Promise((resolve, reject) => {
    console.error('[開始] ダウンロード開始...');

    https.get(url, (response) => {
      // リダイレクト処理
      if (response.statusCode === 302 || response.statusCode === 301) {
        const redirectUrl = response.headers.location;
        if (redirectUrl) {
          console.log(`🔄 リダイレクト: ${redirectUrl}`);
          stopProgressReporting();
          downloadFile(redirectUrl, outputPath).then(resolve).catch(reject);
          return;
        }
      }

      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode}: ${response.statusMessage}`));
        return;
      }

      // Content-Lengthからファイルサイズを取得
      const contentLength = response.headers['content-length'];
      if (contentLength) {
        totalBytes = parseInt(contentLength, 10);
        console.log(`📦 ファイルサイズ: ${(totalBytes / 1024 / 1024).toFixed(2)}MB`);
      }

      startProgressReporting('ダウンロード中');

      const fileStream = createWriteStream(outputPath);

      // ダウンロード進捗を追跡
      response.on('data', (chunk) => {
        downloadedBytes += chunk.length;
      });

      response.on('error', (err) => {
        stopProgressReporting();
        reject(err);
      });

      fileStream.on('error', (err) => {
        stopProgressReporting();
        reject(err);
      });

      pipeline(response, fileStream)
        .then(() => {
          stopProgressReporting();
          console.error('[完了] ダウンロード完了');
          resolve();
        })
        .catch((err) => {
          stopProgressReporting();
          reject(err);
        });
    }).on('error', (err) => {
      stopProgressReporting();
      reject(err);
    });
  });
}

async function extractZip(zipPath: string, outputDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let extractedCount = 0;

    console.error('[開始] ZIP展開開始...');
    startProgressReporting('ZIP展開中');

    const stream = createReadStream(zipPath)
      .pipe(unzipper.Parse())
      .on('entry', (entry: unzipper.Entry) => {
        const fileName = entry.path;
        const type = entry.type;

        if (type === 'File') {
          const fullPath = path.join(outputDir, fileName);
          const dirPath = path.dirname(fullPath);

          // ディレクトリを作成
          if (!fs.existsSync(dirPath)) {
            fs.mkdirSync(dirPath, { recursive: true });
          }

          // ファイルを展開
          entry.pipe(createWriteStream(fullPath))
            .on('finish', () => {
              extractedCount++;
              if (extractedCount % 100 === 0) {
                console.error(`[進捗] ${extractedCount}件のファイルを展開しました`);
              }
            })
            .on('error', (err) => {
              console.error(`⚠️  ファイル展開エラー (${fileName}):`, err.message);
              entry.autodrain();
            });
        } else {
          entry.autodrain();
        }
      })
      .on('finish', () => {
        stopProgressReporting();
        console.error(`[完了] ${extractedCount}件のファイルを展開しました`);

        // 少し待ってからresolve（すべてのファイルストリームが完了するのを待つ）
        setTimeout(() => resolve(), 1000);
      })
      .on('error', (err) => {
        stopProgressReporting();
        console.error('❌ ZIP展開エラー:', err.message);
        reject(err);
      });

    // ストリームのクローズを適切に処理
    stream.on('close', () => {
      console.error('[情報] ストリームがクローズされました');
    });
  });
}

// 実行
downloadAllLaws().catch((error) => {
  stopProgressReporting();
  console.error('❌ エラーが発生しました:', error);
  process.exit(1);
});
