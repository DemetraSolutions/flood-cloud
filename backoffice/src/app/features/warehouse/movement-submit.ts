import { signal } from '@angular/core';
import { FieldTree, TreeValidationResult } from '@angular/forms/signals';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { createFailure, isTrackedConflict, rejection } from './warehouse-errors';

/**
 * The state of one submission of a movement form: the message of a failure, the problems the server found that have no
 * field, and the `Idempotency-Key`, which stays the same on a retry of the same body (a movement written already is not
 * written twice) and changes with the body. The form is kept as it is on a failure.
 */
export class SubmitRun {
  /** The message of a failure that is not about a field. */
  readonly failure = signal<string | null>(null);
  /** What the server refused that no field shows. */
  readonly problems = signal<readonly string[]>([]);
  private readonly key = new IdempotencyKey();

  constructor(private readonly i18n: I18nService) {}

  /** A new attempt starts: the old messages go. */
  begin(): void {
    this.failure.set(null);
    this.problems.set([]);
  }

  /**
   * The key of the submission with this body.
   *
   * @param body The body of the request.
   */
  keyFor(body: object): string {
    return this.key.forBody(body);
  }

  /** The submission was accepted: the next one is another. */
  done(): void {
    this.key.reset();
  }

  /**
   * What a failed write does: the reasons of a `422` (and of a `409` of the lots or serial numbers) go under their fields (and, what has no field, in the problems), any
   * other failure becomes the message.
   *
   * @param error The caught error.
   * @param form The form.
   * @returns The errors for the fields, for the action of `submit`.
   */
  reject(error: unknown, form: FieldTree<unknown>): TreeValidationResult {
    if (error instanceof ApiError && ((error.code === 'VALIDATION_ERROR' && error.details.length > 0) || isTrackedConflict(error))) {
      const found = rejection(this.i18n, error, form);
      this.problems.set(found.problems);
      return found.errors;
    }
    this.failure.set(createFailure(this.i18n, error));
    return undefined;
  }
}
