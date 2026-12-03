import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { ApiData } from '../../core/api/api.types';
import { GroupContext } from '../../core/groups/group-context';
import { I18nService } from '../../core/i18n/i18n.service';
import { Language } from '../../core/i18n/language';
import { SessionService } from '../../core/session/session.service';

/** A guide of the statistics: what a table or chart shows and how to read it. */
export interface Guide {
  /** Identifier, the one a section names in its `guide`. */
  readonly id: string;
  /** Title, in the language of the user. */
  readonly title: string;
  /** Text in the line markup of `parseInfoText` (headings, paragraphs, lists, bold spans). */
  readonly text: string;
  /** Ids of the guides that explain related terms (the glossary entries shown at the end). */
  readonly related: readonly string[];
}

/** What `GET /v1/groups/{groupId}/stats/guides` answers. */
export interface GuideSet {
  /** Language the texts are written in. */
  readonly lang: 'it' | 'en';
  readonly guides: readonly Guide[];
}

/**
 * The guides of the statistics (`GET /v1/groups/{groupId}/stats/guides`), kept in memory only:
 * one request per session and language, shared by Home and every statistics page, so moving
 * between pages never reads them again. The content does not depend on the group: the group of
 * the first read only builds the URL, and a later group change reads nothing.
 *
 * - They are dropped on sign-out (the session becomes anonymous) and when the language changes
 *   (the texts are written in the language of the user); the next {@link load} reads them again.
 * - A failed read is not remembered: {@link load} (called when a guide is drawn) may retry.
 * - While the guides load, or if they cannot be read, there are simply none: no error is shown
 *   and the info buttons are not drawn.
 */
@Service()
export class StatsGuides {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly context = inject(GroupContext);
  private readonly i18n = inject(I18nService);

  /** `null` until the guides have been read. */
  private readonly byId = signal<ReadonlyMap<string, Guide> | null>(null);
  private language: Language | null | undefined = undefined;
  private inFlight = false;
  /** Bumped by every reset: an answer that started before it is dropped when it arrives. */
  private generation = 0;

  constructor() {
    const anonymous = computed(() => this.session.status() === 'anonymous');
    effect(() => {
      if (anonymous()) {
        untracked(() => this.reset());
      }
    });
    effect(() => {
      const language = this.i18n.language();
      untracked(() => {
        // The first value is the starting point, not a change.
        if (this.language !== undefined && this.language !== language) {
          this.reset();
        }
        this.language = language;
      });
    });
  }

  /**
   * Reads the guides unless they are already in memory or being read. Without a current group
   * it does nothing. Meant for an effect: it tracks the group and the contents, so it runs again
   * when the group becomes known and after a reset.
   */
  load(): void {
    const groupId = this.context.groupId();
    this.byId();
    untracked(() => {
      if (groupId === null || this.inFlight || this.byId() !== null) {
        return;
      }
      this.inFlight = true;
      const generation = this.generation;
      this.http
        .get<ApiData<GuideSet>>(`/v1/groups/${encodeURIComponent(groupId)}/stats/guides`)
        .subscribe({
          next: (response) => {
            if (generation === this.generation) {
              this.inFlight = false;
              this.byId.set(new Map(response.data.guides.map((guide) => [guide.id, guide])));
            }
          },
          // Deliberate: a failure is not cached and the guides are optional, the next load retries.
          error: () => {
            if (generation === this.generation) {
              this.inFlight = false;
            }
          },
        });
    });
  }

  /**
   * The guide with this id, `undefined` while the guides are loading, if they failed or if there
   * is none with that id. It reads a signal: call it in a reactive context (a `computed`, a
   * template) and it follows the arrival of the guides.
   *
   * @param id Identifier of the guide.
   */
  guide(id: string): Guide | undefined {
    return this.byId()?.get(id);
  }

  private reset(): void {
    if (this.byId() === null && !this.inFlight) {
      return;
    }
    this.generation += 1;
    this.inFlight = false;
    this.byId.set(null);
  }
}
