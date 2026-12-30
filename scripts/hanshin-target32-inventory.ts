/**
 * TARGET frontier JV 主要ファクター32項目（調査レポート用・生DB対応表・阪神09）
 */
export type Target32Row = {
  no: number
  category: string
  name: string
  dbStatus: "used" | "partial" | "missing"
  dbNote: string
}

export const TARGET32_AUDIT: Target32Row[] = [
  { no: 1, category: "タイム・スピード・独自指数系", name: "補正タイム（馬場差・斤量・距離補正済みの能力指数）", dbStatus: "partial", dbNote: "race_entries.speed_index（前走PIT値として履歴から付与。当走結果列は未使用）" },
  { no: 2, category: "タイム・スピード・独自指数系", name: "ZI指数（前走着順・着差・人気・補正タイム等の総合指数）", dbStatus: "missing", dbNote: "専用列なし" },
  { no: 3, category: "タイム・スピード・独自指数系", name: "基準タイム・レースレベル（クラス別の標準時計・前走レベル比較）", dbStatus: "used", dbNote: "best_course_time_sec・race_class・前走着順・prev_margin_sec" },
  { no: 4, category: "タイム・スピード・独自指数系", name: "ラップタイム（前半3F・道中ラップ・後半3F・上がり3F順位）", dbStatus: "partial", dbNote: "first_3f/last_3f/lap_type（前走PIT）。上がり3F順位・4角順位は未格納" },
  { no: 5, category: "タイム・スピード・独自指数系", name: "PCI・RPCI・PCI3（ペースチェンジ指数・レース全体の瞬発/持続判定）", dbStatus: "partial", dbNote: "pci/rpci/pci3（前走レースのPIT値。当走結果PCIは未使用）" },
  { no: 6, category: "タイム・スピード・独自指数系", name: "JRA-VAN データマイニング（タイム型・対戦型の予想指数および予測タイム）", dbStatus: "missing", dbNote: "専用列なし" },
  { no: 7, category: "馬場・コース・環境条件系", name: "競馬場・コース種別（中央10場・ローカル、芝・ダート・障害）", dbStatus: "used", dbNote: "venue/surface・阪神13セグメント分割" },
  { no: 8, category: "馬場・コース・環境条件系", name: "距離・回り・コース形態（距離区分、右回り/左回り、内回り/外回り、急坂/平坦、芝スタート）", dbStatus: "used", dbNote: "distance/direction/loop/course_code・ダ1400/ダ2000芝スタート識別" },
  { no: 9, category: "馬場・コース・環境条件系", name: "枠番・馬番（コース・距離ごとの内外有利不利・トラックバイアス）", dbStatus: "used", dbNote: "gate・馬番（id下2桁）" },
  { no: 10, category: "馬場・コース・環境条件系", name: "馬場状態（良・稍重・重・不良）", dbStatus: "used", dbNote: "track_condition" },
  { no: 11, category: "馬場・コース・環境条件系", name: "クッション値・含水率（JRA公式発表の馬場硬度・ゴール前/4角含水率）", dbStatus: "partial", dbNote: "cushionのみ。含水率列なし" },
  { no: 12, category: "馬場・コース・環境条件系", name: "開催時期・季節（開催回・開催日・開幕週/最終週、季節、月別）", dbStatus: "used", dbNote: "date/meeting_day・月別・開幕週/最終週原子" },
  { no: 13, category: "競走馬の能力・ローテーション・状態系", name: "前走成績・着差（前走着順、人気、1着馬とのタイム差）", dbStatus: "partial", dbNote: "prev_finish/prev_margin_sec。前走人気はPIT未連携のため未使用" },
  { no: 14, category: "競走馬の能力・ローテーション・状態系", name: "条件替わり（距離短縮/延長、芝替わり/ダート替わり、昇級/降級、クラス別）", dbStatus: "partial", dbNote: "distance_change・芝ダ替わり（前走surface PIT）・race_class。昇級降級明示列なし" },
  { no: 15, category: "競走馬の能力・ローテーション・状態系", name: "脚質・通過順（逃げ・先行・差し・追込、各コーナー通過順位、マクリ）", dbStatus: "partial", dbNote: "前走脚質PITのみ（当走running_styleは探索軸から完全除外）" },
  { no: 16, category: "競走馬の能力・ローテーション・状態系", name: "レース間隔・ローテーション（連闘、中1週〜中3週、休み明け/放牧明け）", dbStatus: "used", dbNote: "interval" },
  { no: 17, category: "競走馬の能力・ローテーション・状態系", name: "斤量・斤量増減（負担重量、前走からの斤量差、トップハンデ/軽ハンデ）", dbStatus: "missing", dbNote: "impost列がSupabase実DBに未作成" },
  { no: 18, category: "競走馬の能力・ローテーション・状態系", name: "馬体重・馬体重増減（当日馬体重、前走比の増減幅）", dbStatus: "used", dbNote: "body_weight/weight_diff" },
  { no: 19, category: "競走馬の能力・ローテーション・状態系", name: "性別・馬齢・毛色・所属（牡・牝・セン、年齢、美浦/栗東/地方/海外）", dbStatus: "partial", dbNote: "sex/age/center。毛色・地方/海外所属の細分は未使用" },
  { no: 20, category: "競走馬の能力・ローテーション・状態系", name: "馬具・去勢（ブリンカー着用・初着用、去勢明け）", dbStatus: "missing", dbNote: "専用列なし" },
  { no: 21, category: "血統系", name: "種牡馬（父）・父系統（サンデーサイレンス系・キングマンボ系などの産駒傾向）", dbStatus: "used", dbNote: "sire/sire_line" },
  { no: 22, category: "血統系", name: "母父（BMS）・母父系統（母の父別の適性・回収率）", dbStatus: "used", dbNote: "broodmare_sire/broodmare_sire_line" },
  { no: 23, category: "血統系", name: "ニックス（父系統 × 母父系統の配合相性）", dbStatus: "partial", dbNote: "sire_line×broodmare_sire_lineの組合せ原子（明示列なし・導出）" },
  { no: 24, category: "血統系", name: "母馬・兄弟実績（牝系・近親の重賞実績や得意条件）", dbStatus: "missing", dbNote: "牝系・兄弟実績テーブル未連携" },
  { no: 25, category: "人物・陣営系", name: "騎手・騎手別コース実績（騎手ごとの勝率・連対率・複勝率・単複回収率）", dbStatus: "partial", dbNote: "jockey名のみ。コース別集計テーブル未連携のため騎手×阪神コースROI原子は未展開" },
  { no: 26, category: "人物・陣営系", name: "乗り替わり・継続騎乗（前走からの騎手変更、トップ騎手強化、テン乗り）", dbStatus: "used", dbNote: "jockey_change/ride_streak" },
  { no: 27, category: "人物・陣営系", name: "減量騎手（見習騎手の斤量減恩恵）", dbStatus: "missing", dbNote: "見習フラグ・減量斤量列なし" },
  { no: 28, category: "人物・陣営系", name: "調教師（厩舎）・所属（厩舎別の得意条件・勝負気配・多頭数出し）", dbStatus: "partial", dbNote: "trainer/center。厩舎別コース集計は未展開（高カーディナリティ）" },
  { no: 29, category: "人物・陣営系", name: "馬主・生産者（馬主別の勝負傾向、ノーザンファーム・社台ファーム等生産牧場別）", dbStatus: "partial", dbNote: "owner/farm列はDBにあり主要牧場バケット原子" },
  { no: 30, category: "調教・オッズ・外部データ系", name: "調教データ（坂路・ウッドチップ等の追い切りコース、4F〜1F時計、ラップ加速、併せ馬）", dbStatus: "missing", dbNote: "専用列なし" },
  { no: 31, category: "調教・オッズ・外部データ系", name: "人気・オッズ帯（単勝の人気順、単勝オッズレンジ別の期待値・回収率）", dbStatus: "used", dbNote: "popularity/win_odds・オッズ帯原子のみ（place_oddsは未来リークのため探索軸から完全除外）" },
  { no: 32, category: "調教・オッズ・外部データ系", name: "時系列オッズ（締切直前の異常投票・急激なオッズ低下の検知）", dbStatus: "missing", dbNote: "専用列なし" },
]

export const TARGET32_EXTERNAL_CSV_NOTE =
  "外部指数・独自CSVデータ：DB取込パイプライン未接続（本調査では未使用）"

/** 本調査での未来リーク監査用（原子IDに place_odds が含まれないこと） */
export const PLACE_ODDS_LEAK_FORBIDDEN = true