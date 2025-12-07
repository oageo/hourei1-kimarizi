const sass = require("sass");
const path = require("path");

module.exports = function(eleventyConfig) {
  // Sassコンパイル
  eleventyConfig.addTemplateFormats("scss");
  eleventyConfig.addExtension("scss", {
    outputFileExtension: "css",
    compile: async function(inputContent, inputPath) {
      let parsed = path.parse(inputPath);
      if (parsed.name.startsWith("_")) {
        return;
      }

      let result = sass.compileString(inputContent, {
        loadPaths: [parsed.dir || ".", "node_modules"]
      });

      return async () => result.css;
    }
  });

  // パススルーコピー
  eleventyConfig.addPassthroughCopy("src/assets/js");
  eleventyConfig.addPassthroughCopy({
    "src/_data/karutaData.json": "data/karutaData.json"
  });

  // カスタムフィルター
  eleventyConfig.addFilter("formatDate", function(dateString) {
    if (!dateString) return "未生成";
    return dateString.substring(0, 10);
  });

  // グローバルデータ
  eleventyConfig.addGlobalData("karutaData", () => {
    try {
      return require("./src/_data/karutaData.json");
    } catch {
      return { laws: [], totalCount: 0, withKimarijiCount: 0, generatedAt: null };
    }
  });

  return {
    dir: {
      input: "src",
      output: "_site",
      includes: "_includes",
      data: "_data"
    },
    templateFormats: ["njk", "html", "md"],
    htmlTemplateEngine: "njk",
    markdownTemplateEngine: "njk"
  };
};
