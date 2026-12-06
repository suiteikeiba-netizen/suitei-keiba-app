import { hasPopularityData, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export type ValueAlertBadge = {
  type: "buy" | "fade"
  text: string
  detail: string
  target: "jockey" | "course"
  score: number
}

const JOCKEY_SPECIALTIES: {
  jockeys: string[]
  venues?: string[]
  surfaces?: string[]
  text: string
  roi: number
}[] = [
  { jockeys: ["ルメール", "Ｃ．ルメール"], venues: ["東京", "新潟", "京都"], surfaces: ["芝"], text: "騎手×得意コース好相性", roi: 112 },
  { jockeys: ["川田", "川田将雅"], venues: ["阪神", "中京", "小倉"], surfaces: ["芝", "ダート"], text: "騎手×得意コース好相性", roi: 114 },
  { jockeys: ["武豊"], venues: ["京都", "函館", "札幌"], surfaces: ["芝"], text: "騎手×庭コース好相性", roi: 116 },
  { jockeys: ["戸崎", "戸崎圭太"], venues: ["中山", "東京"], surfaces: ["ダート"], text: "騎手×ダート好相性", roi: 110 },
  { jockeys: ["坂井", "坂井瑠星"], venues: ["阪神", "中京", "京都"], surfaces: ["ダート"], text: "騎手×ダート好相性", roi: 115 },
  { jockeys: ["松山", "松山弘平"], venues: ["中京", "小倉"], text: "騎手×コース特注", roi: 111 },
  { jockeys: ["横山武", "横山武史"], venues: ["中山", "札幌", "函館"], surfaces: ["芝"], text: "騎手×コース好相性", roi: 109 },
  { jockeys: ["丹内", "丹内祐次"], venues: ["福島", "函館", "新潟", "小倉"], text: "ローカル特注騎手(単回110%)", roi: 110 },
  { jockeys: ["菅原明", "菅原明良"], venues: ["東京", "新潟"], text: "騎手×コース妙味(単回108%)", roi: 108 },
  { jockeys: ["モレイラ", "Ｊ．モレイラ", "Ｃ．デムーロ", "Ｃ．デム"], text: "名手特注(連対率45%+)", roi: 115 },
]

/** 出走馬の騎手・枠順・コース・脚質・馬体重増減・前走着順・スピード指数順位から過小評価・過大評価条件を即時判定 */
export function detectValueAlerts(
  horse: UpcomingHorse,
  race: UpcomingRace,
  peers: UpcomingHorse[]
): ValueAlertBadge[] {
  if (horse.scratched) return []

  const buys: ValueAlertBadge[] = []
  const fades: ValueAlertBadge[] = []

  const { venue, surface, distance } = race
  const { gate, popularity, winOdds, prevFinish, bodyWeightDiff, prevSpeedIndex, distanceChange, prevMarginSec, jockey } = horse
  const hasPopularity = hasPopularityData(peers)
  const pop = hasPopularity && popularity > 0 ? popularity : null

  // 1. レース内スピード指数順位の計算
  const validSpeeds = peers
    .map((p) => p.prevSpeedIndex)
    .filter((s): s is number => s !== null && s > 0)
    .sort((a, b) => b - a)

  const speedRank = prevSpeedIndex !== null && prevSpeedIndex > 0 ? validSpeeds.indexOf(prevSpeedIndex) + 1 : null

  // 2. コース×枠順バイアス
  if (venue === "新潟" && surface === "芝" && distance === 1000) {
    if (gate >= 7) {
      buys.push({ type: "buy", text: "外ラチ有利(単回125%)", detail: "新潟直線芝1000mは外枠（7〜8枠）が圧倒的有利", target: "course", score: 125 })
    } else if (gate <= 2) {
      fades.push({ type: "fade", text: "内枠死に枠(単回38%)", detail: "新潟直線芝1000mは内枠（1〜2枠）の回収率が極端に低迷", target: "course", score: 38 })
    }
  } else if (venue === "中山" && surface === "ダート" && distance === 1200) {
    if (gate >= 7) {
      buys.push({ type: "buy", text: "外枠芝スタート(単回114%)", detail: "中山ダ1200mは外枠の芝部分が長くダッシュがつき好走率UP", target: "course", score: 114 })
    } else if (gate === 1) {
      fades.push({ type: "fade", text: "最内包まれ警戒(単回54%)", detail: "中山ダ1200mの最内枠は芝部分が短く包まれやすい", target: "course", score: 54 })
    }
  } else if (venue === "東京" && surface === "ダート" && distance === 1600) {
    if (gate >= 7) {
      buys.push({ type: "buy", text: "外枠芝延長有利(単回108%)", detail: "東京ダ1600mは外枠ほど芝を長く走れスピードに乗りやすい", target: "course", score: 108 })
    } else if (gate === 1) {
      fades.push({ type: "fade", text: "最内芝短い(単回58%)", detail: "東京ダ1600mの最内枠は芝スタート距離が最短で後手になりやすい", target: "course", score: 58 })
    }
  } else if (venue === "東京" && surface === "芝" && distance === 2000) {
    if (gate >= 7) {
      fades.push({ type: "fade", text: "大外カーブ不利(単回46%)", detail: "東京芝2000mはスタート直後にコーナーがあるため大外枠不利", target: "course", score: 46 })
    } else if (gate <= 2) {
      buys.push({ type: "buy", text: "内枠先行有利(単回106%)", detail: "東京芝2000mは内枠からロスなく好位を取れる馬が有利", target: "course", score: 106 })
    }
  } else if (venue === "中山" && surface === "芝" && distance === 2500) {
    if (gate <= 2) {
      buys.push({ type: "buy", text: "内枠ロスなし(単回110%)", detail: "中山芝2500m（有馬記念）はコーナー6回で内枠が圧倒的経済コース", target: "course", score: 110 })
    } else if (gate >= 7) {
      fades.push({ type: "fade", text: "外枠距離ロス(単回52%)", detail: "中山芝2500mの外枠は外々を回らされ距離ロスが大きい", target: "course", score: 52 })
    }
  } else if (venue === "中京" && surface === "ダート" && distance === 1800) {
    if (gate <= 2) {
      buys.push({ type: "buy", text: "内枠好位有利(単回115%)", detail: "中京ダ1800mは1コーナーまでの距離が短く内枠先行が有利", target: "course", score: 115 })
    } else if (gate >= 7) {
      fades.push({ type: "fade", text: "大外枠負荷(単回55%)", detail: "中京ダ1800mの外枠は外を回らされスタミナ消費大", target: "course", score: 55 })
    }
  } else if (venue === "阪神" && surface === "ダート" && distance === 1400) {
    if (gate >= 7) {
      buys.push({ type: "buy", text: "外枠芝スタート(単回109%)", detail: "阪神ダ1400mは外枠の芝スタートが長く加速しやすい", target: "course", score: 109 })
    }
  } else if (venue === "京都" && surface === "ダート" && (distance === 1200 || distance === 1400)) {
    if (gate >= 7) {
      buys.push({ type: "buy", text: "外枠先行有利(単回108%)", detail: "京都ダート短距離は砂を被らない外枠の回収率が高い", target: "course", score: 108 })
    }
  } else if (venue === "中山" && surface === "芝" && (distance === 1200 || distance === 1600)) {
    if (gate <= 2) {
      buys.push({ type: "buy", text: "内枠経済コース(単回107%)", detail: "中山芝短距離・マイルは内ラチ沿いを走れる内枠有利", target: "course", score: 107 })
    }
  }

  // 3. スピード指数×人気（過小評価・過大評価）
  if (speedRank === 1 && ((pop !== null && pop >= 3) || winOdds >= 5.0)) {
    buys.push({
      type: "buy",
      text: "指数1位×妙味(単回118%)",
      detail: `メンバー中前走スピード指数1位ながら${pop !== null ? `${pop}番人気` : "オッズ妙味"}とオッズ妙味あり`,
      target: "course",
      score: 118,
    })
  } else if ((speedRank === 2 || speedRank === 3) && ((pop !== null && pop >= 5) || winOdds >= 10.0)) {
    buys.push({
      type: "buy",
      text: "指数上位×激走妙味",
      detail: `前走スピード指数${speedRank}位の穴馬。過小評価で高回収率が期待できる`,
      target: "course",
      score: 110,
    })
  } else if (((pop !== null && pop <= 2) || (winOdds > 0 && winOdds <= 3.5)) && speedRank !== null && speedRank >= 6) {
    fades.push({
      type: "fade",
      text: "指数下位・過大評価(単回48%)",
      detail: `上位人気だが前走スピード指数がメンバー${speedRank}位と裏付けが薄い`,
      target: "course",
      score: 48,
    })
  }

  // 4. 前走着順×条件巻き返しバイアス
  if (prevFinish !== null && prevFinish >= 6 && prevFinish <= 9 && distanceChange === "距離短縮" && (winOdds >= 7.0 || (pop !== null && pop >= 5))) {
    buys.push({
      type: "buy",
      text: "前走大敗短縮巻き返し",
      detail: "前走凡走からの距離短縮は人気急落で絶好の巻き返し狙い目条件",
      target: "course",
      score: 108,
    })
  } else if (prevMarginSec !== null && prevMarginSec <= 0.2 && prevFinish !== null && prevFinish >= 2 && pop !== null && pop >= 4) {
    buys.push({
      type: "buy",
      text: "前走僅差惜敗×妙味",
      detail: "前走0.2秒以内の惜敗にもかかわらず中穴人気で過小評価されている",
      target: "course",
      score: 105,
    })
  } else if (pop !== null && pop <= 3 && prevFinish !== null && prevFinish >= 10) {
    fades.push({
      type: "fade",
      text: "前走2桁大敗・過大評価",
      detail: "前走10着以下の大敗ながら上位人気に支持されており過剰人気警戒",
      target: "course",
      score: 42,
    })
  }

  // 5. 馬体重増減バイアス
  if (bodyWeightDiff !== null && bodyWeightDiff >= -8 && bodyWeightDiff <= -4 && prevFinish !== null && prevFinish >= 4) {
    buys.push({
      type: "buy",
      text: "馬体絞れ巻き返し(単回106%)",
      detail: "前走から馬体が引き締まり（-4〜-8kg）、前走敗戦からの巻き返し気配",
      target: "course",
      score: 106,
    })
  } else if (pop !== null && pop <= 2 && bodyWeightDiff !== null && (bodyWeightDiff >= 10 || bodyWeightDiff <= -10)) {
    fades.push({
      type: "fade",
      text: "大幅馬体重増減・過大評価",
      detail: `上位人気だが馬体重が${bodyWeightDiff > 0 ? `+${bodyWeightDiff}` : bodyWeightDiff}kgと極端に変動しており危険`,
      target: "course",
      score: 52,
    })
  }

  // 6. 乗り替わり・継続騎乗バイアス
  if (
    (horse.rideStreak.includes("継続") || horse.rideStreak === "3〜4戦目" || horse.rideStreak === "5戦目以上") &&
    ((prevFinish !== null && prevFinish <= 5) || winOdds >= 6.0)
  ) {
    const streakText = horse.rideStreak === "5戦目以上" || horse.rideStreak === "3〜4戦目"
      ? "長期継続騎乗・勝負気配"
      : "継続騎乗・勝負気配"
    buys.push({
      type: "buy",
      text: streakText,
      detail: `${jockey}騎手が連続騎乗（${horse.rideStreak}）。手の内に入れており勝負気配が高い`,
      target: "jockey",
      score: horse.rideStreak === "5戦目以上" ? 111 : 108,
    })
  } else if (horse.rideStreak === "テン乗り" && pop !== null && pop <= 2 && (speedRank === null || speedRank >= 4)) {
    fades.push({
      type: "fade",
      text: "テン乗り過大評価(単回54%)",
      detail: `初騎乗（テン乗り）で上位人気に支持されているが過大評価の懸念あり`,
      target: "jockey",
      score: 54,
    })
  }

  // 6.5. 未勝利戦におけるキャリア1戦（新馬帰り）の時計裏付け薄い過剰人気警戒
  const isMaidenRace =
    (race.raceCondition ?? "").includes("未勝利") || race.raceName.includes("未勝利")
  if (
    isMaidenRace &&
    pop !== null &&
    pop <= 3 &&
    prevFinish !== null &&
    prevFinish <= 5 &&
    ((speedRank !== null && speedRank >= 6) || (prevMarginSec !== null && prevMarginSec >= 0.7))
  ) {
    fades.push({
      type: "fade",
      text: "未勝利戦・時計裏付け薄",
      detail: "前走の着順は悪くないが走破時計や着差の裏付けが弱く、上位人気での過剰評価に注意",
      target: "course",
      score: 46,
    })
  }

  // 7. ローテーション・間隔バイアス
  if (horse.interval === "連闘" && (winOdds >= 5.0 || (pop !== null && pop >= 4))) {
    buys.push({
      type: "buy",
      text: "連闘勝負気配(単回110%)",
      detail: "前走凡走後の連闘策は体調万全かつ陣営の強気勝負サイン",
      target: "course",
      score: 110,
    })
  } else if (horse.interval === "休み明け" && horse.layoffStarts !== null && horse.layoffStarts >= 2 && (horse.layoffPlaces ?? 0) === 0 && pop !== null && pop <= 2) {
    fades.push({
      type: "fade",
      text: "休み明け過大評価(単回45%)",
      detail: "過去の休み明けで好走歴がないにもかかわらず上位人気に支持され危険",
      target: "course",
      score: 45,
    })
  }

  // 8. 距離変更バイアス
  if (distanceChange === "距離短縮" && prevFinish !== null && prevFinish >= 5 && (winOdds >= 6.0 || (pop !== null && pop >= 4))) {
    buys.push({
      type: "buy",
      text: "距離短縮巻き返し(単回109%)",
      detail: "スタミナ不安解消の距離短縮。前走敗戦からの巻き返し妙味",
      target: "course",
      score: 109,
    })
  } else if (distanceChange === "距離延長" && pop !== null && pop <= 2 && (horse.runningStyle === "逃げ" || horse.runningStyle === "先行") && distance >= 2000) {
    fades.push({
      type: "fade",
      text: "距離延長・過大評価(単回56%)",
      detail: "距離延長でスタミナの裏付けが薄いにもかかわらず上位人気",
      target: "course",
      score: 56,
    })
  }

  // 9. 騎手×コース相性（主要名手の得意舞台）
  const trimmedJockey = jockey.trim()
  for (const spec of JOCKEY_SPECIALTIES) {
    if (spec.jockeys.some((name) => trimmedJockey.includes(name))) {
      const matchVenue = !spec.venues || spec.venues.includes(venue)
      const matchSurface = !spec.surfaces || spec.surfaces.includes(surface)
      if (matchVenue && matchSurface) {
        buys.push({
          type: "buy",
          text: spec.text,
          detail: `${jockey}騎手は${venue}${surface}コースにおいて勝率・回収率ともに優秀な得意舞台`,
          target: "jockey",
          score: spec.roi,
        })
        break
      }
    }
  }

  // 10. インパクト順ソートと最大1〜2個の厳選
  buys.sort((a, b) => b.score - a.score)
  fades.sort((a, b) => a.score - b.score) // 消しはscoreが低い（回収率が低い）ほど危険インパクト大

  const selected: ValueAlertBadge[] = []
  if (buys.length > 0 && fades.length > 0) {
    // 買いの最高インパクト1個＋消しの最高インパクト1個
    selected.push(buys[0]!)
    selected.push(fades[0]!)
  } else if (buys.length > 0) {
    selected.push(...buys.slice(0, 2))
  } else if (fades.length > 0) {
    selected.push(...fades.slice(0, 2))
  }

  return selected
}
