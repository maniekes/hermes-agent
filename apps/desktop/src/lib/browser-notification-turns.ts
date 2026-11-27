// Receipt IDs stay in the document that submitted the turn. Another installation
// may also receive the terminal gateway event and must keep its existing alert.
interface Turn {
  installation: string
  profile: string
  runtime: string
  session?: string
  admission?: string
  seen?: boolean
  receipted?: boolean
  fallbackHandled?: boolean
}

const submitted = new Map<string, Turn>()
const admissionId = /^[0-9a-f]{32}$/

export function trackBrowserPushTurn(submission: string, target: Turn) {
  const current = submitted.get(submission)

  if (current?.admission) { return }

  submitted.set(submission, target)
  if (submitted.size > 256) {
    const oldest = submitted.keys().next().value
    if (oldest !== undefined) { submitted.delete(oldest) }
  }
}

export function bindBrowserPushTurn(submission: string, id: string, runtime: string) {
  const turn = submitted.get(submission)

  if (turn?.runtime === runtime && admissionId.test(id) && (!turn.admission || turn.admission === id)) {
    turn.admission = id
    turn.receipted = true
  }
}

export function matchingBrowserPushTurn(
  submission: string | undefined, id: string, profile: string, runtime: string, installation: string
) {
  if (!admissionId.test(id)) { return undefined }

  const confirm = (turn?: Turn) => turn?.profile === profile && turn.runtime === runtime &&
    turn.installation === installation && (!turn.admission || turn.admission === id)

  // An event can arrive before the receipt. It must name the exact submission.
  const turn = submission ? submitted.get(submission) :
    [...submitted.values()].find(candidate => candidate.admission === id && confirm(candidate))

  if (turn && confirm(turn)) {
    turn.admission = id

    return turn
  }

  return undefined
}

export function ownsBrowserPushAdmission(id: string, profile: string, session: string, installation: string) {
  return [...submitted.values()].some(turn => turn.admission === id &&
    turn.profile === profile && turn.installation === installation &&
    (turn.session === session || turn.runtime === session))
}

export async function findBrowserPushAdmission(proof: string, profile: string, session: string, installation: string) {
  const encoder = new TextEncoder()
  const ids = new Set([...submitted.values()].map(turn => turn.admission).filter(
    (id): id is string => Boolean(id && ownsBrowserPushAdmission(id, profile, session, installation))
  ))

  for (const id of ids) {
    const hash = await crypto.subtle.digest('SHA-256', encoder.encode(id))
    if (Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') === proof) {
      return id
    }
  }

  return undefined
}
