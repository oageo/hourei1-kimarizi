let karutaData = null;
let searchIndex = null;
let segmenter = null;

window.initSearch = function(data) {
  karutaData = data;

  // 表示・検索は書記素クラスタ単位で文字を数える
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
  } else {
    console.warn('⚠️ Intl.Segmenterが利用できません。文字カウントが不正確になる可能性があります。');
  }

  searchIndex = buildSearchIndex(data.laws);

  const searchInput = document.getElementById('search-input');
  searchInput.addEventListener('input', handleSearch);

  // URLパラメータから初期検索
  const params = new URLSearchParams(window.location.search);
  const query = params.get('q');
  if (query) {
    searchInput.value = query;
    performSearch(query);
  }
};

/**
 * テキストを書記素クラスタの配列に分割
 */
function toGraphemes(text) {
  if (segmenter) {
    return [...segmenter.segment(text)].map(s => s.segment);
  } else {
    // フォールバック: Unicode正規表現
    return text.match(/./ug) || [];
  }
}

function buildSearchIndex(laws) {
  const index = new Map();
  const MAX_GRAPHEME_LENGTH = 10;

  for (const law of laws) {
    const graphemes = toGraphemes(law.article1Text);
    const maxLen = Math.min(graphemes.length, MAX_GRAPHEME_LENGTH);

    for (let i = 1; i <= maxLen; i++) {
      const prefix = graphemes.slice(0, i).join('');
      if (!index.has(prefix)) {
        index.set(prefix, []);
      }
      index.get(prefix).push(law);
    }
  }

  return index;
}

function handleSearch(event) {
  const query = event.target.value.trim();

  if (!query) {
    document.getElementById('search-results').innerHTML = `
      <div class="notification is-info is-light">
        上の検索ボックスに法令の第1条を入力してください
      </div>
    `;
    updateUrl('');
    return;
  }

  performSearch(query);
  updateUrl(query);
}

function performSearch(query) {
  const queryGraphemes = toGraphemes(query);
  const queryGraphemeCount = queryGraphemes.length;

  let results;

  // インデックスから高速検索（10文字以内）
  if (queryGraphemeCount <= 10 && searchIndex.has(query)) {
    results = searchIndex.get(query);
  } else {
    // 長いクエリは全体検索
    results = karutaData.laws.filter(law =>
      law.article1Text.startsWith(query)
    );
  }

  displayResults(results, query, queryGraphemeCount);
}

function displayResults(results, query, queryGraphemeCount) {
  const container = document.getElementById('search-results');

  if (results.length === 0) {
    container.innerHTML = `
      <div class="notification is-warning">
        「${escapeHtml(query)}」で始まる法令は見つかりませんでした
      </div>
    `;
    return;
  }

  // 最大100件まで表示
  const displayResults = results.slice(0, 100);

  let html = `<p class="has-text-weight-semibold">検索結果: ${results.length}件`;
  if (results.length > 100) {
    html += ` （上位100件を表示）`;
  }
  html += `</p>`;

  for (const law of displayResults) {
    html += renderLawCard(law, query, queryGraphemeCount);
  }

  container.innerHTML = html;
}

function renderLawCard(law, query, queryGraphemeCount) {
  const kimarijiHtml = renderKimarijiText(law, query, queryGraphemeCount);
  const egovUrl = `https://elaws.e-gov.go.jp/document?lawid=${law.lawId}`;

  return `
    <div class="card">
      <div class="card-content">
        <p class="title is-5">
          <a href="${egovUrl}" target="_blank" rel="noopener">${escapeHtml(law.lawTitle)}</a>
        </p>
        <p class="subtitle is-6">${escapeHtml(law.lawNum)}</p>
        <div class="content">
          ${kimarijiHtml}
        </div>
      </div>
    </div>
  `;
}

function renderKimarijiText(law, query, queryGraphemeCount) {
  const { article1Text, kimarijiLength } = law;
  const textGraphemes = toGraphemes(article1Text);

  if (queryGraphemeCount <= kimarijiLength) {
    // パターン1 & 2: クエリ <= 決まり字
    const searchPart = textGraphemes.slice(0, queryGraphemeCount).join('');
    const remainingKimariji = textGraphemes.slice(queryGraphemeCount, kimarijiLength).join('');
    const remaining = textGraphemes.slice(kimarijiLength).join('');

    return `<span class="has-text-weight-bold has-background-primary-light">${escapeHtml(searchPart)}</span>${
      remainingKimariji ? `<span class="has-text-weight-bold">${escapeHtml(remainingKimariji)}</span>` : ''
    }<span class="has-text-primary"> / </span><span class="has-text-grey">${escapeHtml(remaining)}</span>`;
  } else {
    // パターン3: クエリ > 決まり字
    const highlightPart = textGraphemes.slice(0, queryGraphemeCount).join('');
    const remaining = textGraphemes.slice(queryGraphemeCount).join('');

    return `<span class="has-text-weight-bold has-background-primary-light">${escapeHtml(highlightPart)}</span>${
      remaining ? `<span class="has-text-primary"> / </span><span class="has-text-grey">${escapeHtml(remaining)}</span>` : ''
    }`;
  }
}

function updateUrl(query) {
  const url = new URL(window.location);
  if (query) {
    url.searchParams.set('q', query);
  } else {
    url.searchParams.delete('q');
  }
  window.history.replaceState({}, '', url);
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
