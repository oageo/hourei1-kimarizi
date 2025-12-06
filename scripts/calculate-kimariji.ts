import fs from 'fs';
import path from 'path';
import { parseXmlFile, getAllXmlFiles, LawData } from './parse-xml';
import { Trie } from './utils/trie';

const LAWS_XML_DIR = './laws-xml';
const OUTPUT_JSON = './src/_data/karutaData.json';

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

    // XMLをパース
    console.log('🔍 XMLファイルをパース中...');
    startProgressReporting('XMLパース中', xmlFiles.length);

    const laws: LawData[] = [];
    let parseErrors = 0;
    let noArticle1Count = 0;

    for (let i = 0; i < xmlFiles.length; i++) {
      const file = xmlFiles[i];
      const lawData = parseXmlFile(file);

      if (lawData) {
        if (lawData.article1Text) {
          laws.push(lawData);
        } else {
          noArticle1Count++;
        }
      } else {
        parseErrors++;
      }

      updateProgress(i + 1);

      // 100件ごとに詳細ログ
      if ((i + 1) % 100 === 0) {
        console.error(`[詳細] パース完了: ${i + 1}件 (成功: ${laws.length}件, 第1条なし: ${noArticle1Count}件, エラー: ${parseErrors}件)`);
      }
    }

    stopProgressReporting();
    console.log(`✅ ${laws.length}件の法令データを抽出`);

    if (parseErrors > 0) {
      console.error(`⚠️  ${parseErrors}件のXMLファイルでパースエラーが発生しました`);
    }
    if (noArticle1Count > 0) {
      console.error(`ℹ️  ${noArticle1Count}件の法令で第1条が見つかりませんでした`);
    }

    // Trie木を構築
    console.log('🌳 Trie木を構築中...');
    console.error('[開始] Trie木構築開始...');
    startProgressReporting('Trie木構築中', laws.length);

    const trie = new Trie();
    for (let i = 0; i < laws.length; i++) {
      const law = laws[i];
      trie.insert(law.article1Text, law.lawId);
      updateProgress(i + 1);

      if ((i + 1) % 1000 === 0) {
        console.error(`[詳細] Trie木構築: ${i + 1}件完了`);
      }
    }

    stopProgressReporting();
    console.error('[完了] Trie木構築完了');

    // 決まり字を計算
    console.log('🔤 決まり字を計算中（書記素クラスタ単位）...');
    console.error('[開始] 決まり字計算開始...');
    startProgressReporting('決まり字計算中', laws.length);

    const karutaLaws: KarutaLaw[] = [];
    const kimarijiStats = {
      length1: 0,      // 1文字
      length2to5: 0,   // 2-5文字
      length6to10: 0,  // 6-10文字
      length11plus: 0, // 11文字以上
      fullText: 0      // 全文一致
    };

    for (let i = 0; i < laws.length; i++) {
      const law = laws[i];
      const kimariji = trie.findKimariji(law.article1Text, law.lawId);
      const kimarijiLength = trie.getKimarijiLength(kimariji);

      karutaLaws.push({
        ...law,
        kimariji,
        kimarijiLength
      });

      // 統計情報を収集
      if (kimarijiLength === law.article1Text.length) {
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

      updateProgress(i + 1);

      if ((i + 1) % 1000 === 0) {
        console.error(`[詳細] 決まり字計算: ${i + 1}件完了`);
      }
    }

    stopProgressReporting();
    console.error('[完了] 決まり字計算完了');

    // 出力ディレクトリを作成
    console.log('💾 JSONファイルを出力中...');
    const outputDir = path.dirname(OUTPUT_JSON);
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    // JSONに出力
    const output = {
      generatedAt: new Date().toISOString(),
      totalCount: karutaLaws.length,
      withKimarijiCount: karutaLaws.filter(l => l.kimarijiLength > 0).length,
      laws: karutaLaws
    };

    fs.writeFileSync(OUTPUT_JSON, JSON.stringify(output, null, 2), 'utf-8');

    const fileSize = fs.statSync(OUTPUT_JSON).size;
    console.log('\n✅ 出力完了');
    console.log('📊 統計情報:');
    console.log(`   - 全法令数: ${output.totalCount.toLocaleString()}件`);
    console.log(`   - 決まり字あり: ${output.withKimarijiCount.toLocaleString()}件`);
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
