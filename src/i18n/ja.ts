export const ja = {
  meta: {
    name: 'AI 生成画像チェッカー',
    title: 'AI 生成画像チェッカー｜画像が AI 生成かどうかを判定',
    description:
      '電子透かし、メタデータ、画素に残る生成パターンを解析して、画像が AI 生成かどうかと生成元のサービスを判定します。解析はブラウザ内で完結し、画像は外部に送信されません。',
    skip: '画像の選択へ移動',
    language: '言語',
  },

  nav: {
    label: 'ページ内メニュー',
    how: '仕組み',
    scope: '対応サービス',
    notes: '注意点',
    faq: 'よくある質問',
  },

  hero: {
    title: 'AI 生成画像を見分ける',
    lead: '電子透かし、メタデータ、画素に残る生成パターンを解析して、AI 生成かどうかと生成元のサービスを判定します。',
  },

  drop: {
    label: '解析する画像を選択',
    title: '画像をドラッグ＆ドロップ',
    hint: 'クリックして選択、または貼り付け（Ctrl + V）',
    hintTouch: 'タップして画像を選択',
    choose: '画像を選択',
    sample: 'サンプルで試す',
    privacy: '解析はブラウザ内で完結します。画像は外部に送信されません。',
    sampleName: 'サンプル画像.png',
    pastedName: '貼り付けた画像',
  },

  how: {
    title: '判定の仕組み',
    step1: {
      title: 'メタデータを読む',
      text: 'C2PA の来歴情報や、生成ツールが書き込んだメタデータを確認します。',
    },
    step2: {
      title: '画素を解析する',
      text: '生成 AI の画像には、絵柄に関係なく同じ位置に現れる固有のパターンがあります。このパターンと照合します。',
    },
    step3: {
      title: '根拠を表示する',
      text: '検出した根拠を強い順に表示します。弱い根拠だけで AI 生成と判定することはありません。',
    },
  },

  scope: {
    title: '対応サービス',
    google: {
      name: 'Google',
      also: 'Gemini・Imagen',
      what: '画素のパターン、右下のロゴ、来歴情報',
      when: '再保存・縮小・切り抜き・回転後も検出',
    },
    openai: {
      name: 'OpenAI',
      also: 'ChatGPT・gpt-image',
      what: '画素のパターン、来歴情報',
      when: '再保存・縮小・切り抜き・回転後も検出',
    },
    open: {
      name: 'FLUX・Stable Diffusion',
      also: 'Midjourney・Seedream',
      what: 'デコーダー由来のパターン、メタデータ',
      when: '再保存していない原寸の画像のみ',
    },
    tile: {
      name: 'Runway Frames',
      also: 'FLUX 1.1 pro',
      what: '再保存後も残る 16px 周期のパターン',
      when: 'リサイズされていない画像のみ',
    },
    other: {
      name: 'その他',
      also: 'Adobe Firefly・Microsoft など',
      what: '来歴情報、メタデータ、公開済みの電子透かし',
      when: 'ファイルに情報が残っている場合',
    },
  },

  notes: {
    title: '注意点',
    note1: {
      title: '未検出でも実写とは限りません',
      text: '痕跡を残さない生成 AI もあります。強い圧縮や縮小、別の AI での再生成によって痕跡が消える場合もあります。',
    },
    note2: {
      title: '元のファイルで調べてください',
      text: 'スクリーンショットや SNS 経由の画像はメタデータが失われ、画素のパターンも弱くなります。',
    },
    note3: {
      title: '誤検出を避ける設計です',
      text: '実写を AI 生成と誤判定しないことを優先しています。数千枚の実写で検証した基準を超えた場合だけ判定に使うため、AI 生成画像を見逃すことがあります。',
    },
    aside:
      'Google と OpenAI の電子透かし（SynthID）は、各社の公式ツールでしか読み取れません。重要な判断には <a href="https://synthid.com/" target="_blank" rel="noopener noreferrer">SynthID Detector</a> などを併用してください。',
  },

  faq: {
    title: 'よくある質問',
    q1: {
      q: '画像は外部に送信されますか？',
      a: '送信されません。解析はすべてブラウザ内で行います。例外は、ご自身の API キーで「OpenAI の API で確認」を実行した場合で、このときだけ画像が OpenAI に送信されます。',
    },
    q2: {
      q: '対応している画像形式は？',
      a: 'PNG、JPEG、WebP、AVIF、GIF など、ブラウザで表示できる形式に対応しています。再保存していない元のファイルが最も正確です。',
    },
    q3: {
      q: '「生成された画像です」と「疑いがあります」の違いは？',
      a: '根拠の強さの違いです。来歴情報に記録がある場合や、偶然では起こりえない強さでパターンが一致した場合は「生成された画像です」と表示します。一致が弱い場合は「可能性が高い」「疑いがあります」と表示します。',
    },
    q4: {
      q: '詳細検査とは？',
      a: '通常の検査で何も検出されなかった画像を、回転・変形・貼り込みを想定して再検査する機能です。30 秒〜1 分半ほどかかります。',
    },
    q5: {
      q: '判定が間違っていると思ったら？',
      a: '「判定の根拠」で、何が検出されたかを確認してください。最終的な確認には公式ツールの併用をおすすめします。',
    },
  },

  foot: {
    top: 'ページの先頭へ',
    privacy: '解析はすべてブラウザ内で行われます。',
    fonts: 'フォント：Zen Maru Gothic、Nunito（SIL Open Font License）',
  },

  report: {
    again: '別の画像を調べる',
    busy: '解析中',
    busySteps: [
      'メタデータを読み込んでいます',
      '画素のパターンを照合しています',
      '切り抜きや縮小を確認しています',
      '結果をまとめています',
    ],
    failure: 'この画像は解析できませんでした（{reason}）。',
    unknownError: '原因不明',
    imageAlt: '解析した画像',
    busyAlt: '解析中の画像',
    kicker: '判定結果',
    source: '生成元',
    sourceNone: '不明',
    synthid: 'SynthID（電子透かし）',
    synthidAbout: 'SynthID について',
    synthidNote:
      'SynthID は、Google と OpenAI が生成画像に埋め込んでいる不可視の電子透かしです。透かし自体は各社の公式ツールでしか読み取れません。',
    meter: '根拠の強さ',
    meterNote: '根拠の強さ（AI 生成である確率ではありません）',
    findings: '判定の根拠',
    count: '{n} 件',
    findingsEmpty: '電子透かし、来歴情報、メタデータのいずれも検出されませんでした。',
    findingsExtra: 'その他の検査項目（{n} 件）',
    more: '詳細',
    detailNote: '',
    rawData: 'メタデータ（{n} 件）',
    spectrum: '周波数スペクトル',
    mapCaption: '枠内で生成 AI のパターンを検出しました。',
    pixelNote: '画像をデコードできなかったため、メタデータのみ解析しました。',
    keyNote:
      '検出用データの一部を読み込めませんでした。Google・OpenAI の画像を検出できない可能性があります。ページを再読み込みしてください。',
    seconds: '{n} 秒',
  },

  verdict: {
    reworked: '{first} で生成し、{last} で編集した画像とみられます',
    made: '{maker} で生成された画像です',
    madeUnnamed: 'AI で生成された画像です',
    likely: '{maker} で生成された可能性が高い画像です',
    likelyUnnamed: 'AI で生成された可能性が高い画像です',
    part: '画像の一部が {maker} で生成されています',
    partUnnamed: '画像の一部が AI で生成されています',
    edited: 'AI で編集された画像です',
    possible: 'AI 生成の疑いがあります',
    camera: 'AI 生成の痕跡は検出されませんでした',
    weak: '確かな痕跡は検出されませんでした',
    none: 'AI 生成の痕跡は検出されませんでした',
  },

  summary: {
    reworked:
      '{first} と {last} の両方のパターンを検出しました。{first} で生成した画像を {last} で編集したものとみられます。',
    made: '来歴情報、電子透かし、または画素のパターンから、AI 生成であることを確認しました。',
    likely: '生成 AI の画像に共通する明確なパターンを検出しました。',
    part: '画像の一部で生成 AI のパターンを検出しました。AI 生成画像を並べたり貼り込んだりしたものか、加工で一部の痕跡が消えたものとみられます。画像全体が AI 生成とは限りません。',
    edited: '来歴情報に、AI で一部を編集した記録があります。画像全体が AI 生成とは限りません。',
    possible: '生成 AI の画像に似た特徴がありますが、断定できる強さではありません。',
    camera:
      'カメラで撮影した記録があり、AI 生成を示す根拠は検出されませんでした。ただし、記録は書き換えられる場合があります。',
    weak: '判定に使える根拠は検出されませんでした。実写であることの証明にはなりません。',
    none: '電子透かし、来歴情報、画素のパターンのいずれも検出されませんでした。再保存やスクリーンショットで痕跡は消えるため、実写であることの証明にはなりません。',
    statistical: '弱い兆候はありますが、実写でも数 % の画像に現れるものです。',
    named: 'ファイル名は生成 AI サービスの命名形式ですが、ファイル名は自由に変更できます。',
    processed: '強い加工の特徴があり、痕跡が消えている可能性があります。',
  },

  synthid: {
    provenance: 'あり（記録あり）',
    inferred: 'あり（推定）',
    absent: 'なし（推定）',
    unknown: '不明',
    official: '公式ツールでの確認が必要',
  },

  strength: {
    definitive: '確定',
    strong: '強',
    moderate: '中',
    weak: '弱',
    info: '参考',
    real: '実写の根拠',
  },

  names: {
    ai: '生成 AI',
    family: '{name} 系',
    other: 'その他の生成 AI サービス',
    local: 'ローカル生成',
    decoder: '復号器',
    standard: '標準の',
    etc: ' など',
    separator: '・',
  },

  evidence: {
    recordAi: {
      headline: '来歴情報に「AI 生成」の記録があります',
      note: 'ファイルに付与された来歴情報（Content Credentials など）による記録です。',
    },
    recordEdit: {
      headline: '来歴情報に「AI で編集」の記録があります',
      note: 'ファイルに付与された来歴情報（Content Credentials など）による記録です。',
    },
    recordCamera: {
      headline: 'カメラで撮影した記録があります',
      note: '撮影機器が書き込んだ来歴情報です。',
    },
    recordWatermark: {
      headline: '来歴情報に電子透かしの記録があります',
      note: '不可視の電子透かしを埋め込んだことが記録されています。',
    },
    record: {
      headline: '来歴情報（Content Credentials）が付与されています',
      note: '作成者と使用ツールの記録です。',
    },
    generator: {
      headline: '生成ツールのメタデータが残っています',
      note: '{maker} が書き込んだ生成設定です。',
    },
    label: {
      headline: '「AI 生成」のラベルが付いています',
      note: 'サービスがファイルに書き込んだ表示です。',
    },
    credit: {
      headline: 'クレジット欄に生成 AI サービスの名前があります',
      note: 'ファイルに書き込まれた作成者情報です。',
    },
    software: {
      headline: '作成ソフトの名前が記録されています',
      note: 'メタデータの情報です。書き換えられる場合があります。',
    },
    cameraInfo: {
      headline: 'カメラの情報が記録されています',
      note: '機種や撮影設定のメタデータです。書き換えられる場合があります。',
    },
    deepNone: {
      headline: '詳細検査でも一致するパターンは検出されませんでした',
      note: '回転・変形・貼り込みを想定して再検査した結果です。',
    },
    none: {
      headline: '既知のパターンとは一致しませんでした',
      note: 'Google・OpenAI の生成パターンと照合した結果です。',
    },
    hint: {
      headline: '{maker} のパターンに似た弱い反応があります',
      note: '判定基準には届かない弱い一致です。これだけでは AI 生成とは言えません。',
    },
    part: {
      headline: '画像の一部が {maker} で生成されています',
      note: '並べられた画像や貼り込まれた領域でパターンが一致しました。',
    },
    pattern: {
      headline: '{maker} の生成パターンを検出しました',
      note: '絵柄に関係なく、毎回同じ位置に現れるパターンです。',
    },
    tile: {
      headline: '{maker} のデコーダー由来のパターンを検出しました',
      note: '画像の復号時に残る、ごく弱い周期的なパターンです。',
    },
    geminiLogo: {
      headline: 'Gemini のロゴ（右下の星）を検出しました',
      note: 'Gemini アプリが画像の隅に重ねるマークです。',
    },
    dalleMark: {
      headline: 'DALL·E のカラーバーを検出しました',
      note: 'DALL·E 2 が画像の隅に付けていたマークです。',
    },
    filename: {
      headline: 'ファイル名が {maker} の命名形式です',
      note: 'ファイル名は簡単に変更できるため、弱い根拠です。',
    },
    size: {
      headline: '生成 AI でよく使われる画像サイズです',
      note: '実写でも同じサイズの場合があります。参考情報です。',
    },
    lattice: {
      headline: '周期的な細かいパターンがあります',
      note: '拡大処理や印刷の網点でも現れるため、参考情報です。',
    },
    watermark: {
      headline: '{maker} の電子透かしを検出しました',
      note: '画像に埋め込まれた不可視の透かしです。',
    },
    metadata: {
      headline: 'メタデータに生成 AI の記録があります',
      note: '',
    },
    other: {
      headline: 'その他の情報',
      note: '',
    },
  },

  deep: {
    title: '詳細検査',
    about:
      '回転・変形・貼り込みを想定して、時間をかけて再検査します。30 秒〜1 分半ほどかかります。',
    start: '詳細検査を実行',
    stop: '中止',
    auto: '何も検出されなかった場合は、自動で詳細検査を行う',
    preparing: '準備中',
    stopped: '詳細検査を中止しました。',
    failed: '詳細検査を完了できませんでした。もう一度お試しください。',
    found: 'パターンを検出し、判定結果を更新しました（{n} 秒）。',
    notFound: '詳細検査でも検出されませんでした（{n} 秒）。',
    stages: {
      tilt: '大きな回転を確認しています',
      panels: '並べられた画像を確認しています',
      embedded: '貼り込まれた画像を確認しています',
      warp: '変形を補正して照合しています',
      turn: '向きと回転を変えて照合しています',
      carrier: 'パターンの傾きを確認しています',
      crops: '向きを変えて切り抜きを照合しています',
    },
  },

  official: {
    title: '公式ツールで確認する',
    about:
      'Google と OpenAI の電子透かし（SynthID）は、各社の公式ツールでしか読み取れません。重要な判断には併用してください。',
    synthid: 'SynthID Detector を開く',
    credentials: '来歴情報を検証する',
    apiSummary: 'OpenAI の API キーをお持ちの方',
    apiAbout:
      'OpenAI の公式 API に画像を送信し、OpenAI の電子透かしと来歴情報の有無を確認します。実行すると、この画像が OpenAI に送信されます。API キーはタブを閉じると破棄されます。',
    keyLabel: 'OpenAI の API キー',
    send: 'OpenAI の API で確認',
    asking: 'OpenAI に問い合わせています…',
    failed: '確認できませんでした。',
    detected: '検出',
    notDetected: '未検出',
    record: '来歴情報（C2PA）',
    generated: '{date} 生成',
    empty: '結果がありませんでした。',
    errors: {
      auth: 'API キーが正しくないか、この機能を利用する権限がありません。',
      rate: '利用上限に達しました。しばらく待ってからお試しください。',
      network: 'OpenAI に接続できませんでした。通信環境を確認してください。',
      http: 'OpenAI からエラーが返されました。',
      format: 'OpenAI の応答を読み取れませんでした。',
    },
  },

  forensics: {
    title: '特徴解析（参考）',
    about:
      '幾何・周波数・ノイズなどの特徴を測り、実写と生成画像の測定値に照らして統合します。この結果は参考で、上の判定結果には影響しません。',
    running: '特徴を解析しています',
    failed: '特徴解析を完了できませんでした。',
    gauge: '生成画像らしさ',
    accuracy:
      '検証用の画像（写真 {photos} 件・生成画像 {synthetic} 件）で、正しい側に寄ったのは写真 {photoHits} 件・生成画像 {syntheticHits} 件、逆の結果は写真 {photoErrors} 件・生成画像 {syntheticErrors} 件で、残りは判定不能でした。最近のスマートフォンの写真では未検証です。',
    heatmap: '周囲と質感が違う領域を表示',
    lines: '検出した直線を表示',
    models: '学習済みモデルも使う（初回に約 50 MB を読み込みます。画像は送信しません）',
    traces: 'カメラ由来の痕跡',
    state: {
      synthetic: '統計的な特徴は生成画像に近い',
      camera: '統計的な特徴は撮影された写真に近い',
      undetermined: '判定不能',
    },
    doubt: {
      small: '画像が小さく、特徴を安定して測れません。',
      flat: '平坦な部分や細部が少なく、測れる特徴が足りません。',
      mixed: '写真寄りの特徴と生成画像寄りの特徴が混ざっています。',
      conflict: 'カメラ由来の痕跡があるため、生成画像寄りの結果は採用しません。',
    },
    lean: {
      synthetic: '生成画像寄り',
      camera: '写真寄り',
      trace: 'カメラの痕跡',
    },
    groups: {
      geometry: {
        name: '幾何学解析',
        about: '直線を検出し、消失点とパースの整合を調べます。',
        empty: '直線が少ないため、対象外です。',
      },
      light: {
        name: '光源・反射解析',
        about: '水面や床への反射が、実像と整合しているかを調べます。',
        empty: '反射とみられる部分が無いため、対象外です。',
      },
      frequency: {
        name: '周波数解析',
        about: 'FFT・DCT・ウェーブレットで、細部の統計を調べます。',
        empty: '画像が小さいため、対象外です。',
      },
      sensor: {
        name: '撮像ノイズ解析',
        about: '撮像素子・レンズ・現像処理に由来する痕跡を調べます。',
        empty: '平坦な部分が少ないため、対象外です。',
      },
      reconstruction: {
        name: '再構築誤差解析',
        about: '予測や縮小・復元で失われる情報量を調べます。',
        empty: '画像が小さいため、対象外です。',
      },
      local: {
        name: '局所領域解析',
        about: '区画ごとに調べ、周囲と性質が違う領域を示します。',
        empty: '細部のある区画が少ないため、対象外です。',
      },
      statistics: {
        name: '統計的特徴の解析',
        about:
          '周波数・隣り合う画素の関係・色など約 600 個の統計量を、実写と生成画像で調整した式にかけます。',
        empty: '対象外です。',
      },
      learned: {
        name: '学習済みモデルによる解析',
        about:
          '軽量な学習済みモデル（DINOv2-small・TAESD）で、特徴の安定性と再構築誤差を調べます。',
        empty: '「学習済みモデルも使う」を選ぶと実行します。',
      },
    },
    measures: {
      spectrumSlope: { name: 'スペクトルの傾き', about: '細部ほど弱くなる度合い。' },
      spectrumTail: {
        name: '高周波の過不足',
        about: '最も細かい成分が、傾きから予想される量より多いか少ないか。',
      },
      spectrumPeak: {
        name: '周期的なピーク',
        about: '特定の周波数だけが強い箇所。拡大処理や生成時の格子で現れます。',
      },
      spectrumAnisotropy: { name: '方向による偏り', about: '縦横と斜めで細部の量が違う度合い。' },
      dctKurtosis: { name: 'DCT 係数の分布', about: '8×8 ブロックの周波数成分の裾の重さ。' },
      waveletKurtosis: { name: 'ウェーブレット係数の分布', about: '局所的な細部の裾の重さ。' },
      waveletScale: { name: '細部の階層比', about: '最も細かい層と一段粗い層のエネルギーの比。' },
      waveletParent: { name: '階層間の連動', about: '粗い層の輪郭に、細かい層が伴う度合い。' },
      autocorrPeak: { name: '自己相関のピーク', about: 'ノイズ成分が一定の間隔で繰り返す度合い。' },
      gradientKurtosis: { name: '勾配の分布', about: '明るさの変化の裾の重さ。' },
      edgeSharpness: { name: '輪郭の鋭さ', about: '強い輪郭が 1〜2 画素で立ち上がる度合い。' },
      noiseLevel: { name: 'ノイズの量', about: '平坦な部分に残るノイズの大きさ（対数）。' },
      noiseUniformity: { name: 'ノイズのむら', about: '場所ごとのノイズ量のばらつき。' },
      noiseSlope: {
        name: '明るさとノイズの関係',
        about: '撮像素子では、明るいほどノイズが増えます（順位相関）。',
      },
      noiseKurtosis: { name: 'ノイズの分布', about: 'ノイズの裾の重さ。' },
      noiseCorrelation: {
        name: '隣接画素のノイズの相関',
        about: '補間や現像処理で生じる、隣り合う画素の連動。',
      },
      cfaTrace: {
        name: '市松状の 2 画素周期',
        about:
          'カラーフィルター配列（CFA）の補間で生じる規則性。一部の生成 AI にも現れるため、参考値です。',
      },
      aberration: {
        name: '倍率色収差',
        about: '赤と青のずれが、中心から外へ一貫して増えているか（t 値）。',
      },
      codingCost: {
        name: '予測符号化の符号長',
        about: '周囲の画素から予測したときの、1 画素あたりの情報量。',
      },
      codingScale: { name: '解像度による符号長の差', about: '原寸と 1/2 での情報量の差。' },
      resampleError: {
        name: '再構築誤差',
        about: '1/2 に縮小して戻したときに失われる細部の割合（対数）。',
      },
      vanishingSupport: {
        name: '消失点で説明できる線',
        about: '検出した直線のうち、3 つまでの消失点に向かう線の割合。',
      },
      vanishingResidual: { name: '消失点からのずれ', about: '線が消失点から外れる角度の平均。' },
      perspectiveConflict: {
        name: 'パースの食い違い',
        about: '同じ向きの線を画像の半分ずつで調べたときの、消失点の方向の差。',
      },
      cameraConsistency: {
        name: 'カメラとしての整合',
        about: '3 つの消失点から求めた焦点距離の食い違い（0 に近いほど整合）。',
      },
      mirrorStrength: { name: '鏡像の一致', about: '水平な軸で折り返した上下の一致度。' },
      mirrorShift: {
        name: '鏡像の横ずれ',
        about: '反射と実像の横方向のずれ（画像の幅に対する割合）。',
      },
      localOutliers: {
        name: '周囲と質感が違う区画',
        about: '細部の質が画像全体と大きく違う区画の割合。ピントの差でも出ます。',
      },
      statisticsProbe: {
        name: '統計的特徴による分類',
        about:
          '周波数の分布、隣り合う画素の差の出方、DCT 係数、色の統計をまとめて分類した値。大きいほど生成画像寄り。',
      },
      rigidStability: {
        name: '特徴の安定性（RIGID）',
        about:
          'わずかなノイズを加えたときに、視覚モデルの各パッチの特徴がどれだけ変わらないか（コサイン類似度の平均）。',
      },
      featureProbe: {
        name: '特徴空間での分類（UnivFD 方式）',
        about: '視覚モデルの特徴を小さな分類器にかけた値。大きいほど生成画像寄り。',
      },
      autoencoderError: {
        name: '自己符号化器の再構築誤差（AEROBLADE 方式）',
        about: '潜在拡散モデルの軽量な自己符号化器で圧縮して戻したときの誤差（対数）。',
      },
      autoencoderSimilarity: {
        name: '再構築前後の特徴の類似度（AEROBLADE 方式）',
        about:
          '自己符号化器で圧縮して戻した画像と元の画像を、視覚モデルの特徴で比べた類似度。高いほどよく再現されています。',
      },
      cornealMismatch: {
        name: '両目の反射のずれ',
        about:
          '両目に写る光源の反射の位置の差（両目の間隔に対する割合）。顔が写っていて、学習済みモデルを使う場合だけ測ります。',
      },
    },
  },
};

export type Messages = typeof ja;
