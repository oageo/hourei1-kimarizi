import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { parseXmlFile, getAllXmlFiles, LawData } from './parse-xml';
import { PatriciaTrie } from './utils/patricia-trie';

const LAWS_XML_DIR = './laws-xml';
const OUTPUT_JSON = './src/_data/karutaData.json';
const TEMP_LAWS_FILE = './laws-xml/.temp-laws.jsonl';

interface KarutaLaw extends LawData {
  kimariji: string;
  kimarijiLength: number;
}

let progressInterval: NodeJS.Timeout | null = null;
let currentOperation = '';
let processedCount = 0;
let totalCount = 0;

function startProgressReporting(operation: string, total: number): void {
  currentOperation = operation;
  processedCount = 0;
  totalCount = total;

  // 3秒ごとに進捗を標準エラー出力に表示
  progressInterval = setInterval(() => {
    const percentage = totalCount > 0 ? ((processedCount / totalCount) * 100).toFixed(1) : '0.0';
    console.error(`[進捗] ${currentOperation} (${processedCount}/${totalCount} - ${percentage}%)`);
  }, 3000);
}

function updateProgress(count?: number): void {
  if (count !== undefined) {
    processedCount = count;
  } else {
    processedCount++;
  }
}

function stopProgressReporting(): void {
  if (progressInterval) {
    clearInterval(progressInterval);
    progressInterval = null;
  }
}

/**
 * 第1パス: XMLファイルをパースして一時ファイルに保存
 * メモリ効率のため、大きな配列を持たずにストリーム的に処理
 */
async function pass1_parseXmlToTempFile(xmlFiles: string[]): Promise<{
  validCount: number;
  noArticle1Count: number;
  parseErrors: number;
}> {
  console.log('🔍 [第1パス] XMLファイルをパース中...');
  startProgressReporting('XMLパース中', xmlFiles.length);

  // 既存の一時ファイルを削除
  if (fs.existsSync(TEMP_LAWS_FILE)) {
    fs.unlinkSync(TEMP_LAWS_FILE);
  }

  const writeStream = fs.createWriteStream(TEMP_LAWS_FILE, { encoding: 'utf-8' });
  let validCount = 0;
  let noArticle1Count = 0;
  let parseErrors = 0;

  for (let i = 0; i < xmlFiles.length; i++) {
    const file = xmlFiles[i];
    const lawData = parseXmlFile(file);

    if (lawData) {
      if (lawData.article1Text) {
        // JSONL形式で1行ずつ書き込み
        writeStream.write(JSON.stringify(lawData) + '\n');
        validCount++;
      } else {
        noArticle1Count++;
      }
    } else {
      parseErrors++;
    }

    updateProgress(i + 1);

    if ((i + 1) % 100 === 0) {
      console.error(`[詳細] パース完了: ${i + 1}件 (成功: ${validCount}件, 第1条なし: ${noArticle1Count}件, エラー: ${parseErrors}件)`);
    }
  }

  // ストリームをクローズ
  await new Promise<void>((resolve, reject) => {
    writeStream.end((err: Error | null | undefined) => {
      if (err) reject(err);
      else resolve();
    });
  });

  stopProgressReporting();
  console.log(`✅ ${validCount}件の法令データを一時ファイルに保存`);

  return { validCount, noArticle1Count, parseErrors };
}

/**
 * 第2パス: 一時ファイルからパトリシアトライを構築
 */
async function pass2_buildPatriciaTrie(): Promise<PatriciaTrie> {
  console.log('🌳 [第2パス] パトリシアトライを構築中...');

  // まず行数をカウント
  const lineCount = await countLines(TEMP_LAWS_FILE);
  console.error('[開始] パトリシアトライ構築開始...');
  console.error('💡 パトリシアトライは共通接頭辞を圧縮するため、通常のTrieより省メモリです');
  startProgressReporting('パトリシアトライ構築中', lineCount);

  const trie = new PatriciaTrie();
  const fileStream = fs.createReadStream(TEMP_LAWS_FILE, { encoding: 'utf-8' });
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  let count = 0;
  for await (const line of rl) {
    if (line.trim()) {
      const lawData: LawData = JSON.parse(line);
      trie.insert(lawData.article1Text, lawData.lawId);
      count++;

      if (count % 1000 === 0) {
        console.error(`[詳細] パトリシアトライ構築: ${count}件完了`);
        updateProgress(count);
      }
    }
  }

  updateProgress(lineCount);
  stopProgressReporting();
  console.error('[完了] パトリシアトライ構築完了');

  // メモリ使用量を表示
  const { nodeCount, totalEdgeLabelChars } = trie.estimateMemoryUsage();
  console.error(`[統計] ノード数: ${nodeCount.toLocaleString()}, エッジラベル文字数合計: ${totalEdgeLabelChars.toLocaleString()}`);

  return trie;
}

/**
 * 第3パス: 決まり字を計算して最終出力を生成
 */
async function pass3_calculateKimarijiAndOutput(trie: PatriciaTrie): Promise<void> {
  console.log('🔤 [第3パス] 決まり字を計算中（書記素クラスタ単位）...');

  const lineCount = await countLines(TEMP_LAWS_FILE);
  console.error('[開始] 決まり字計算開始...');
  startProgressReporting('決まり字計算中', lineCount);

  const kimarijiStats = {
    length1: 0,
    length2to5: 0,
    length6to10: 0,
    length11plus: 0,
    fullText: 0
  };

  // 出力ディレクトリを作成
  const outputDir = path.dirname(OUTPUT_JSON);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // 出力JSONの開始
  const outputStream = fs.createWriteStream(OUTPUT_JSON, { encoding: 'utf-8' });
  outputStream.write('{\n');
  outputStream.write(`  "generatedAt": "${new Date().toISOString()}",\n`);
  outputStream.write(`  "totalCount": ${lineCount},\n`);

  // withKimarijiCountは後で計算する必要があるため、一旦プレースホルダー
  let withKimarijiCount = 0;

  outputStream.write('  "laws": [\n');

  const fileStream = fs.createReadStream(TEMP_LAWS_FILE, { encoding: 'utf-8' });
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  let count = 0;
  const sampleLaws: KarutaLaw[] = [];

  for await (const line of rl) {
    if (line.trim()) {
      const lawData: LawData = JSON.parse(line);
      const kimariji = trie.findKimariji(lawData.article1Text, lawData.lawId);
      const kimarijiLength = trie.getKimarijiLength(kimariji);

      const karutaLaw: KarutaLaw = {
        ...lawData,
        kimariji,
        kimarijiLength
      };

      // 統計情報を収集
      if (kimarijiLength > 0) {
        withKimarijiCount++;
      }

      if (kimarijiLength === lawData.article1Text.length) {
        kimarijiStats.fullText++;
      } else if (kimarijiLength === 1) {
        kimarijiStats.length1++;
      } else if (kimarijiLength <= 5) {
        kimarijiStats.length2to5++;
      } else if (kimarijiLength <= 10) {
        kimarijiStats.length6to10++;
      } else {
        kimarijiStats.length11plus++;
      }

      // サンプル用に最初の5件を保存
      if (sampleLaws.length < 5) {
        sampleLaws.push(karutaLaw);
      }

      // JSONに書き込み（カンマ区切り）
      if (count > 0) {
        outputStream.write(',\n');
      }
      outputStream.write('    ' + JSON.stringify(karutaLaw));

      count++;
      if (count % 1000 === 0) {
        console.error(`[詳細] 決まり字計算: ${count}件完了`);
        updateProgress(count);
      }
    }
  }

  updateProgress(lineCount);
  outputStream.write('\n  ]\n');
  outputStream.write('}\n');

  await new Promise<void>((resolve, reject) => {
    outputStream.end((err: Error | null | undefined) => {
      if (err) reject(err);
      else resolve();
    });
  });

  stopProgressReporting();
  console.error('[完了] 決まり字計算完了');

  // withKimarijiCountを後から更新
  const outputContent = fs.readFileSync(OUTPUT_JSON, 'utf-8');
  const updatedContent = outputContent.replace(
    /"totalCount": \d+,/,
    `"totalCount": ${lineCount},\n  "withKimarijiCount": ${withKimarijiCount},`
  );
  fs.writeFileSync(OUTPUT_JSON, updatedContent, 'utf-8');

  // 統計情報を表示
  const fileSize = fs.statSync(OUTPUT_JSON).size;
  console.log('\n✅ 出力完了');
  console.log('📊 統計情報:');
  console.log(`   - 全法令数: ${lineCount.toLocaleString()}件`);
  console.log(`   - 決まり字あり: ${withKimarijiCount.toLocaleString()}件`);
  console.log(`   - データサイズ: ${(fileSize / 1024 / 1024).toFixed(2)} MB`);
  console.log('\n📈 決まり字の長さ分布:');
  console.log(`   - 1文字: ${kimarijiStats.length1.toLocaleString()}件`);
  console.log(`   - 2-5文字: ${kimarijiStats.length2to5.toLocaleString()}件`);
  console.log(`   - 6-10文字: ${kimarijiStats.length6to10.toLocaleString()}件`);
  console.log(`   - 11文字以上: ${kimarijiStats.length11plus.toLocaleString()}件`);
  console.log(`   - 全文一致: ${kimarijiStats.fullText.toLocaleString()}件`);

  // サンプルデータを表示
  console.log('\n📝 サンプルデータ (最初の5件):');
  for (let i = 0; i < sampleLaws.length; i++) {
    const law = sampleLaws[i];
    const displayText = law.article1Text.length > 30
      ? law.article1Text.substring(0, 30) + '...'
      : law.article1Text;
    console.log(`   ${i + 1}. ${law.lawTitle}`);
    console.log(`      決まり字: "${law.kimariji}" (${law.kimarijiLength}文字)`);
    console.log(`      第1条: "${displayText}"`);
  }
}

/**
 * 行数をカウント
 */
async function countLines(filePath: string): Promise<number> {
  const fileStream = fs.createReadStream(filePath, { encoding: 'utf-8' });
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  let count = 0;
  for await (const line of rl) {
    if (line.trim()) {
      count++;
    }
  }

  return count;
}

/**
 * メイン処理: 3パス方式で処理（パトリシアトライ使用）
 */
async function calculateKimariji(): Promise<void> {
  console.log('📖 `laws-xml`ディレクトリ中のXMLファイルを読み込み中...');

  try {
    // 全XMLファイルを取得
    console.error('[開始] XMLファイル検索中...');
    const xmlFiles = getAllXmlFiles(LAWS_XML_DIR);
    console.log(`📄 ${xmlFiles.length}件のXMLファイルを発見`);

    if (xmlFiles.length === 0) {
      console.error('⚠️  `laws-xml`ディレクトリ中にXMLファイルが見つかりませんでした。');
      console.error('💡 先に `pnpm download:laws` を実行してください。');
      process.exit(1);
    }

    // 第1パス: XMLをパースして一時ファイルに保存
    const { validCount, noArticle1Count, parseErrors } = await pass1_parseXmlToTempFile(xmlFiles);

    if (parseErrors > 0) {
      console.error(`⚠️  ${parseErrors}件のXMLファイルでパースエラーが発生しました`);
    }
    if (noArticle1Count > 0) {
      console.error(`ℹ️  ${noArticle1Count}件の法令で第1条が見つかりませんでした`);
    }

    if (validCount === 0) {
      console.error('⚠️  有効な法令データが見つかりませんでした');
      process.exit(1);
    }

    // 第2パス: パトリシアトライを構築
    const trie = await pass2_buildPatriciaTrie();

    // 第3パス: 決まり字を計算して出力
    await pass3_calculateKimarijiAndOutput(trie);

    // 一時ファイルを削除
    console.log('🗑️  一時ファイルを削除中...');
    if (fs.existsSync(TEMP_LAWS_FILE)) {
      fs.unlinkSync(TEMP_LAWS_FILE);
    }

  } catch (error) {
    stopProgressReporting();
    throw error;
  }
}

calculateKimariji().catch((error) => {
  stopProgressReporting();
  console.error('❌ エラーが発生しました:', error);
  process.exit(1);
});
