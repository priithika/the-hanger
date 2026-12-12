/** Thrown when a record does not exist OR belongs to another account/closet.
 *  We never distinguish the two, so ids from the other closet reveal nothing. */
export class NotFoundError extends Error {
  constructor(what = "Not found") {
    super(what);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}
