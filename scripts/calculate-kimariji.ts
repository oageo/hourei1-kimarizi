import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { parseXmlFile, getAllXmlFiles, LawData } from './parse-xml';
import { PatriciaTrie } from './utils/patricia-trie';

const LAWS_XML_DIR = './laws-xml';
const OUTPUT_JSON = './src/_data/karutaData.json';
const TEMP_LAWS_FILE = './laws-xml/.temp-laws.jsonl';
const SORTED_LAWS_FILE = './laws-xml/.temp-laws-sorted.jsonl';
const GRAPHEME_CACHE_FILE = './laws-xml/.temp-graphemes.jsonl';

// 環境変数でアルゴリズムを選択（デフォルトはソートベース）
const USE_PATRICIA_TRIE = process.env.USE_PATRICIA_TRIE === 'true';
const VERBOSE_LOG = process.env.VERBOSE_LOG === 'true';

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
 * サロゲートペア対応の文字分割（Intl.Segmenterの代替）
 * メモリ効率を優先し、正確な書記素クラスタではなくコードポイント単位で分割
 *
 * 注意: 結合文字（例: é = e + ́）は別々の文字として扱われます。
 * ただし、法令文では結合文字はほとんど使用されないため実用上問題ありません。
 */
function toGraphemes(text: string): string[] {
  // Array.from()はサロゲートペアを正しく扱う
  return Array.from(text);
}

interface GraphemeData {
  lawId: string;
  graphemes: string[];
  graphemeLength: number;
}

/**
 * 第2パス（パトリシアトライ版）: 一時ファイルからパトリシアトライを構築
 */
async function pass2_buildPatriciaTrie(): Promise<PatriciaTrie> {
  console.log('🌳 [第2パス] パトリシアトライを構築中...');

  const lineCount = await countLines(TEMP_LAWS_FILE);
  console.error('[開始] パトリシアトライ構築開始...');
  console.error('💡 パトリシアトライは共通接頭辞を圧縮するため、通常のTrieより省メモリです');
  console.error('⚠️  注意: メモリ使用量が多い環境では USE_PATRICIA_TRIE=false を推奨');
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
 * 第2パス（新アプローチ）: 書記素配列を事前計算してキャッシュ
 * これによりIntl.Segmenterの呼び出し回数を大幅削減
 */
async function pass2_precomputeGraphemes(): Promise<void> {
  console.log('📝 [第2パス] 書記素配列を事前計算中...');

  const lineCount = await countLines(TEMP_LAWS_FILE);
  console.error('[開始] 書記素配列計算開始...');
  console.error('💡 書記素配列を事前計算することで、Pass3でのメモリ消費を削減');
  startProgressReporting('書記素配列計算中', lineCount);

  const fileStream = fs.createReadStream(TEMP_LAWS_FILE, { encoding: 'utf-8' });
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  const writeStream = fs.createWriteStream(GRAPHEME_CACHE_FILE, { encoding: 'utf-8' });

  let count = 0;
  for await (const line of rl) {
    if (line.trim()) {
      const lawData: LawData = JSON.parse(line);
      const graphemes = toGraphemes(lawData.article1Text);

      const graphemeData: GraphemeData = {
        lawId: lawData.lawId,
        graphemes,
        graphemeLength: graphemes.length
      };

      writeStream.write(JSON.stringify(graphemeData) + '\n');
      count++;

      if (count % 1000 === 0) {
        console.error(`[詳細] 書記素配列計算: ${count}件完了`);
        updateProgress(count);
      }
    }
  }

  await new Promise<void>((resolve, reject) => {
    writeStream.end((err: Error | null | undefined) => {
      if (err) reject(err);
      else resolve();
    });
  });

  stopProgressReporting();
  console.error('[完了] 書記素配列計算完了');
}

/**
 * 第3パス（ソート版）: 一時ファイルを第1条テキストでソート
 * メモリ効率のため、外部ソート（ストリームベース）を使用
 */
async function pass2_sortLawsByArticle1(): Promise<void> {
  console.log('📊 [第2パス] 法令データを第1条テキストでソート中...');

  const lineCount = await countLines(TEMP_LAWS_FILE);
  console.error('[開始] ソート処理開始...');
  console.error('💡 ソート済みデータを使うことで、決まり字計算時にツリー構造不要');
  startProgressReporting('ソート中', lineCount);

  // メモリに全データを読み込んでソート（ソート自体は比較的軽量）
  const laws: LawData[] = [];
  const fileStream = fs.createReadStream(TEMP_LAWS_FILE, { encoding: 'utf-8' });
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  let count = 0;
  for await (const line of rl) {
    if (line.trim()) {
      laws.push(JSON.parse(line));
      count++;

      if (count % 1000 === 0) {
        updateProgress(count);
      }
    }
  }

  console.error('[ソート] データ読み込み完了、ソート実行中...');

  // 第1条テキストでソート
  laws.sort((a, b) => a.article1Text.localeCompare(b.article1Text, 'ja'));

  console.error('[書き込み] ソート済みデータを書き込み中...');

  // ソート済みデータを新しいファイルに書き込み
  const writeStream = fs.createWriteStream(SORTED_LAWS_FILE, { encoding: 'utf-8' });
  for (const law of laws) {
    writeStream.write(JSON.stringify(law) + '\n');
  }

  await new Promise<void>((resolve, reject) => {
    writeStream.end((err: Error | null | undefined) => {
      if (err) reject(err);
      else resolve();
    });
  });

  stopProgressReporting();
  console.error('[完了] ソート完了');
}

/**
 * 第3パス（パトリシアトライ版）: 決まり字を計算して最終出力を生成
 */
async function pass3_calculateKimarijiAndOutput_PatriciaTrie(trie: PatriciaTrie): Promise<void> {
  console.log('🔤 [第3パス] 決まり字を計算中（書記素クラスタ単位）...');

  const lineCount = await countLines(TEMP_LAWS_FILE);
  console.error('[開始] 決まり字計算開始...');
  console.error('💡 パトリシアトライを使用した高速計算');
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

      if (sampleLaws.length < 5) {
        sampleLaws.push(karutaLaw);
      }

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

  // withKimarijiCountを更新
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
 * 第4パス（最終版）: 書記素キャッシュを使用して決まり字を計算
 * ソート済み + 書記素キャッシュで最小メモリ使用
 */
async function pass4_calculateKimarijiAndOutput_Cached(): Promise<void> {
  console.log('🔤 [第4パス] 決まり字を計算中（書記素キャッシュ使用）...');

  const lineCount = await countLines(SORTED_LAWS_FILE);
  console.error('[開始] 決まり字計算開始...');
  console.error('💡 事前計算した書記素配列を使用（Intl.Segmenter呼び出しゼロ）');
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

  // 法令データと書記素データを同時に読み込み（lawIdでマッピング）
  const laws: LawData[] = [];
  const graphemeMap = new Map<string, GraphemeData>();

  console.error('[読み込み] 法令データ読み込み中...');
  const lawStream = fs.createReadStream(SORTED_LAWS_FILE, { encoding: 'utf-8' });
  const lawRl = readline.createInterface({
    input: lawStream,
    crlfDelay: Infinity
  });

  for await (const line of lawRl) {
    if (line.trim()) {
      laws.push(JSON.parse(line));
    }
  }

  console.error('[読み込み] 書記素キャッシュ読み込み中...');
  const graphemeStream = fs.createReadStream(GRAPHEME_CACHE_FILE, { encoding: 'utf-8' });
  const graphemeRl = readline.createInterface({
    input: graphemeStream,
    crlfDelay: Infinity
  });

  for await (const line of graphemeRl) {
    if (line.trim()) {
      const data: GraphemeData = JSON.parse(line);
      graphemeMap.set(data.lawId, data);
    }
  }

  console.error('[計算] 決まり字を計算中...');

  // 各法令の決まり字を計算
  const karutaLaws: KarutaLaw[] = [];
  let withKimarijiCount = 0;

  for (let i = 0; i < laws.length; i++) {
    const currentLaw = laws[i];
    const currentGraphemeData = graphemeMap.get(currentLaw.lawId)!;
    const currentGraphemes = currentGraphemeData.graphemes;

    if (VERBOSE_LOG && i < 10) {
      console.error(`\n[探索] 法令 ${i + 1}/${laws.length}: ${currentLaw.lawTitle}`);
      console.error(`[探索] 第1条: ${currentLaw.article1Text.substring(0, 50)}...`);
    }

    // 決まり字を見つける: 他のすべての法令と区別できる最短の接頭辞
    let kimarijiLength = 1;
    for (let len = 1; len <= currentGraphemes.length; len++) {
      const prefix = currentGraphemes.slice(0, len).join('');
      let isUnique = true;
      let backwardChecked = 0;
      let forwardChecked = 0;

      // 前方向に探索
      for (let j = i - 1; j >= 0; j--) {
        const otherGraphemeData = graphemeMap.get(laws[j].lawId)!;
        const otherPrefix = otherGraphemeData.graphemes.slice(0, len).join('');
        if (otherPrefix !== prefix) break;
        backwardChecked++;
        if (laws[j].lawId !== currentLaw.lawId) {
          isUnique = false;
          if (VERBOSE_LOG && i < 10) {
            console.error(`[探索] 長さ${len}: 前方${backwardChecked}件目で重複検出 - ${laws[j].lawTitle}`);
          }
          break;
        }
      }

      // 後方向に探索
      if (isUnique) {
        for (let j = i + 1; j < laws.length; j++) {
          const otherGraphemeData = graphemeMap.get(laws[j].lawId)!;
          const otherPrefix = otherGraphemeData.graphemes.slice(0, len).join('');
          if (otherPrefix !== prefix) break;
          forwardChecked++;
          if (laws[j].lawId !== currentLaw.lawId) {
            isUnique = false;
            if (VERBOSE_LOG && i < 10) {
              console.error(`[探索] 長さ${len}: 後方${forwardChecked}件目で重複検出 - ${laws[j].lawTitle}`);
            }
            break;
          }
        }
      }

      if (isUnique) {
        kimarijiLength = len;
        if (VERBOSE_LOG && i < 10) {
          console.error(`[探索] 決定: 長さ${len}で一意 (前方${backwardChecked}件, 後方${forwardChecked}件チェック)`);
        }
        break;
      }
    }

    // 決まり字を取得
    const kimariji = currentGraphemes.slice(0, kimarijiLength).join('');

    if (VERBOSE_LOG && i < 10) {
      console.error(`[結果] 決まり字: "${kimariji}" (${kimarijiLength}文字)\n`);
    }

    const karutaLaw: KarutaLaw = {
      ...currentLaw,
      kimariji,
      kimarijiLength
    };

    karutaLaws.push(karutaLaw);

    // 統計情報を収集
    if (kimarijiLength > 0) {
      withKimarijiCount++;
    }

    if (kimarijiLength === currentGraphemes.length) {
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

    if ((i + 1) % 1000 === 0) {
      console.error(`[詳細] 決まり字計算: ${i + 1}件完了`);
      updateProgress(i + 1);
    }
  }

  console.error('[書き込み] JSONファイルを書き込み中...');

  // 出力JSONの書き込み
  const outputStream = fs.createWriteStream(OUTPUT_JSON, { encoding: 'utf-8' });
  outputStream.write('{\n');
  outputStream.write(`  "generatedAt": "${new Date().toISOString()}",\n`);
  outputStream.write(`  "totalCount": ${lineCount},\n`);
  outputStream.write(`  "withKimarijiCount": ${withKimarijiCount},\n`);
  outputStream.write('  "laws": [\n');

  for (let i = 0; i < karutaLaws.length; i++) {
    if (i > 0) {
      outputStream.write(',\n');
    }
    outputStream.write('    ' + JSON.stringify(karutaLaws[i]));
  }

  outputStream.write('\n  ]\n');
  outputStream.write('}\n');

  await new Promise<void>((resolve, reject) => {
    outputStream.end((err: Error | null | undefined) => {
      if (err) reject(err);
      else resolve();
    });
  });

  updateProgress(lineCount);
  stopProgressReporting();
  console.error('[完了] 決まり字計算完了');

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
  for (let i = 0; i < Math.min(5, karutaLaws.length); i++) {
    const law = karutaLaws[i];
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
 * メイン処理: 3パス方式で処理（ソートベース、ツリー構造不要）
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

    if (USE_PATRICIA_TRIE) {
      console.log('🔧 アルゴリズム: パトリシアトライ（USE_PATRICIA_TRIE=true）');

      // 第2パス: パトリシアトライを構築
      const trie = await pass2_buildPatriciaTrie();

      // 第3パス: 決まり字を計算して出力
      await pass3_calculateKimarijiAndOutput_PatriciaTrie(trie);
    } else {
      console.log('🔧 アルゴリズム: 書記素キャッシュ + ソート（超省メモリ、デフォルト）');
      if (VERBOSE_LOG) {
        console.log('📝 詳細ログモード有効（VERBOSE_LOG=true）');
      }

      // 第2パス: 書記素配列を事前計算
      await pass2_precomputeGraphemes();

      // 第3パス: 第1条テキストでソート
      await pass2_sortLawsByArticle1();

      // 第4パス: 決まり字を計算して出力
      await pass4_calculateKimarijiAndOutput_Cached();
    }

    // 一時ファイルを削除
    console.log('🗑️  一時ファイルを削除中...');
    if (fs.existsSync(TEMP_LAWS_FILE)) {
      fs.unlinkSync(TEMP_LAWS_FILE);
    }
    if (fs.existsSync(SORTED_LAWS_FILE)) {
      fs.unlinkSync(SORTED_LAWS_FILE);
    }
    if (fs.existsSync(GRAPHEME_CACHE_FILE)) {
      fs.unlinkSync(GRAPHEME_CACHE_FILE);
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
