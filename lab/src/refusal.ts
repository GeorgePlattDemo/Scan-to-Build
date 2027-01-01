export class Refusal extends Error {
  readonly code: string;
  readonly subject: string;
  readonly status: "REFUSED" | "UNRESOLVED";

  constructor(code: string, subject = "job", status: "REFUSED" | "UNRESOLVED" = "REFUSED") {
    super(code);
    this.name = "Refusal";
    this.code = code;
    this.subject = subject;
    this.status = status;
  }
}

export function need(test: boolean, code: string, subject = "job", status: "REFUSED" | "UNRESOLVED" = "REFUSED"): void {
  if (!test) throw new Refusal(code, subject, status);
}
