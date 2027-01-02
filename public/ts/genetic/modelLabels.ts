const L = {
  ja: { managed: 'アプリが管理するモデル', about: '初回だけ、固定した公式版をダウンロードしてSHA-256を検証します。探索中だけこの端末内で起動し、終わると停止します。入力や結果を外部へ送信しません。導入しなくても、他の機能はすべて使えます。',
    install: '導入', cancel: '導入を取消', remove: '削除', confirmRemove: '導入したモデルを削除しますか？もう一度使うには再ダウンロードが必要です。',
    download: 'ダウンロード', space: '必要な空き容量', licenses: 'ライセンス', ready: '導入済みです。', missing: '未導入です。', installing: 'ダウンロード・検証中', checking: '状態を確認中…', removing: '削除中…', unavailable: '状態を確認できませんでした。',
    starting: 'モデルを起動中…', startFailed: 'モデルを起動できませんでした。空きメモリを増やして再試行するか、モデルを使わずに実行してください。', needed: '先にモデルを導入してください。' },
  en: { managed: 'Model managed by this app', about: 'The first time only, pinned official releases are downloaded and checked with SHA-256. The model runs on this computer only while a search needs it, then stops. No input or result is sent elsewhere. Everything else works without it.',
    install: 'Install', cancel: 'Cancel install', remove: 'Remove', confirmRemove: 'Remove the installed model? Using it again needs a new download.',
    download: 'Download', space: 'Free space needed', licenses: 'Licenses', ready: 'Installed.', missing: 'Not installed.', installing: 'Downloading and checking', checking: 'Checking…', removing: 'Removing…', unavailable: 'Could not read the state.',
    starting: 'Starting the model…', startFailed: 'The model could not start. Free some memory and retry, or run without the model.', needed: 'Install the model first.' },
} as const;
const FAILURES: Readonly<Record<string, readonly [string, string]>> = {
  unsupported: ['この端末では利用できません（対応：Apple SiliconのMac、Windows x64、Linux x64）。', 'Not available on this computer (supported: Apple silicon Mac, Windows x64, Linux x64).'],
  insufficient_space: ['空き容量が足りません。', 'Not enough free disk space.'], insufficient_memory: ['メモリが足りません（4 GB以上が必要）。', 'Not enough memory (4 GB or more is required).'],
  download: ['ダウンロードが完了しませんでした。接続を確認して再試行してください。', 'The download did not finish. Check the connection and retry.'],
  checksum: ['ダウンロードした内容が公式の固定版と一致しないため、破棄しました。', 'The download did not match the pinned official release and was discarded.'],
  verification: ['この端末で実行環境を起動できませんでした。', 'The runtime could not be started on this computer.'], cancelled: ['導入を取り消しました。', 'Installation cancelled.'],
};
const japanese = () => document.documentElement.lang === 'ja';
export type ModelLabel = keyof typeof L.en;
export const modelText = (key: ModelLabel): string => L[japanese() ? 'ja' : 'en'][key];
export function failureText(code: unknown): string | null { const entry = typeof code === 'string' ? FAILURES[code] : undefined; return entry ? entry[japanese() ? 0 : 1] : null; }
