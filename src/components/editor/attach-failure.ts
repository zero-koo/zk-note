/** Why a file is not in its 노트. */

const WHY = {
  tooLarge: "20MB 를 넘는 파일은 연결돼 있을 때만 넣을 수 있습니다. 연결된 뒤 다시 넣어 주세요.",
  notKept: "이 기기에 저장하지 못해 연결 없이 넣을 수 없습니다. 연결된 뒤 다시 넣어 주세요.",
  inTrash: "노트가 휴지통에 있습니다. 되살린 뒤 다시 넣어 주세요.",
  noteUnread: "노트를 열 수 없습니다. 지워졌을 수 있습니다.",
};
/** The file cannot go in, for a reason of this app's own. */
export class NotAttachedError extends Error {
  readonly why: keyof typeof WHY;

  constructor(why: keyof typeof WHY, options?: ErrorOptions) {
    super(why, options);
    this.why = why;
  }
}

/** Why `file` is not in the 노트, for the 사용자. */
export const attachFailure = (file: File, error: unknown): string =>
  error instanceof NotAttachedError
    ? `${file.name} 을(를) 넣지 못했습니다. ${WHY[error.why]}`
    : `${file.name} 을(를) 올리지 못했습니다. 연결을 확인한 뒤 다시 넣어 주세요.`;
