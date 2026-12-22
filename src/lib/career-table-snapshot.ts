import rawSnapshot from "@/data/career-table-snapshot.json"
import {
  buildCareerStarts,
  type CareerEntryRow,
  type CareerOpponentRow,
  type CareerStart,
} from "@/lib/career-table"

type SnapshotTuple = [
  id: string,
  date: string,
  raceName: string,
  raceClass: string,
  age: number | null,
  venue: string,
  surface: string,
  distance: number,
  direction: string,
  loop: string,
  fieldSize: number | null,
  gate: number | null,
  finish: number,
  popularity: number | null,
  timeSec: number | null,
  jockey: string,
  impost: number | null,
  bodyWeight: number | null,
  weightDiff: number | null,
  going: string,
  last3f: number | null,
  oppName: string,
  oppFinish: number | null,
  oppTimeSec: number | null,
]

type CareerTableSnapshotData = {
  generatedAt?: string
  dates?: string[]
  horses?: Record<string, SnapshotTuple[]>
}

const SNAPSHOT = rawSnapshot as unknown as CareerTableSnapshotData

/** DB無応答・時間切れ時の代替表示用。開催週出走馬の事前同梱過去走から成績表を組み立てる。 */
export function readCareerTableSnapshot(horseName: string, through = ""): CareerStart[] | null {
  const name = horseName.trim()
  if (!name || !SNAPSHOT.horses) return null
  const tuples = SNAPSHOT.horses[name]
  if (!Array.isArray(tuples) || tuples.length === 0) return null

  const entries: CareerEntryRow[] = []
  const opponents: CareerOpponentRow[] = []
  for (const row of tuples) {
    const date = row[1]
    if (!date || date.length !== 10) continue
    if (through && date > through) continue
    const finish = row[12]
    if (!Number.isFinite(finish) || finish <= 0) continue
    const bodyWeight = row[17]
    const validBody = bodyWeight !== null && bodyWeight >= 300 && bodyWeight <= 600
    const last3f = row[20]
    const validLast3f = last3f !== null && last3f >= 20 && last3f <= 60
    const impost = row[16]
    const validImpost = impost !== null && Number.isFinite(impost) && impost > 0 && impost <= 70
    entries.push({
      id: row[0],
      date,
      raceName: row[2],
      raceClass: row[3],
      age: row[4],
      isLocal: false,
      horse: name,
      venue: row[5],
      surface: row[6],
      distance: row[7] > 0 ? row[7] : 0,
      direction: row[8],
      loop: row[9],
      fieldSize: row[10],
      gate: row[11],
      finish,
      popularity: row[13],
      timeSec: row[14],
      jockey: row[15],
      impost: validImpost ? impost : null,
      bodyWeight: validBody ? Math.round(bodyWeight) : null,
      weightDiff: validBody ? row[18] : null,
      going: row[19],
      last3f: validLast3f ? last3f : null,
      prevFinish: null,
      prevMarginLabel: "",
      prevMarginSec: null,
    })
    const oppName = row[21]
    const oppFinish = row[22]
    if (oppName && (oppFinish === 1 || oppFinish === 2)) {
      opponents.push({
        date,
        venue: row[5],
        raceName: row[2],
        surface: row[6],
        distance: row[7] > 0 ? row[7] : 0,
        horse: oppName,
        finish: oppFinish,
        timeSec: row[23],
      })
    }
  }
  if (entries.length === 0) return null
  return buildCareerStarts(entries, opponents)
}
