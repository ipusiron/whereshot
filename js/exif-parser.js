/**
 * WhereShot - Exifメタデータ抽出エンジン
 * Created by IPUSIRON - セキュリティ重視のOSINTツール
 */

class ExifParser {
    constructor() {
        this.extractedData = null;
        this.readFailed = false;
        this.generation = 0;
    }

    /**
     * 画像ファイルからExif情報を抽出
     * @param {File} file - 画像ファイル
     * @returns {Promise<{data: object, readFailed: boolean}>} 解析ごとのExif情報と読み取り状態
     */
    async extractExifData(file) {
        const generation = ++this.generation;
        let data;
        let readFailed;
        try {
            const buffer = await file.arrayBuffer();
            const tags = ExifReader.load(buffer, { expanded: true });
            data = WhereShotLogic.normalizeTags(tags);
            readFailed = Object.values(data).every(value => value === null);
        } catch {
            readFailed = true;
            data = WhereShotLogic.normalizeTags({});
        }
        if (generation === this.generation) {
            this.extractedData = data;
            this.readFailed = readFailed;
        }
        return { data, readFailed };
    }
    /**
     * 抽出されたデータを取得
     * @returns {object|null} 抽出されたデータ
     */
    getExtractedData() {
        return this.extractedData;
    }

    /**
     * データをクリア（セキュリティ目的）
     */
    clearData() {
        ++this.generation;
        this.readFailed = false;
        if (this.extractedData) {
            window.WhereShotUtils.SecurityUtils.clearSensitiveData(this.extractedData);
            this.extractedData = null;
        }
    }

}

// シングルトンインスタンスを作成
window.WhereShotExifParser = new ExifParser();
