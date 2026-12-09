import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { SecurityAlerts } from '../activity/security-alerts';
import { I18nService } from '../i18n/i18n.service';
import { UmDialogs } from '../um/um-dialogs';
import { UmMode } from '../um/um-mode';
import { TPipe } from '../i18n/t-pipe';
import { CountBadge } from '../../shared/ui/count-badge/count-badge';
import { IconButton } from '../../shared/ui/icon-button/icon-button';
import { Icon } from '../../shared/ui/icon/icon';
import { GroupContext } from '../groups/group-context';
import { GroupFeatures } from '../groups/group-features';
import { GroupSelector } from './group-selector';
import { GlobalSearch } from '../search/global-search';
import { SearchLauncher } from '../search/search-launcher';
import { SearchTrigger } from '../search/search-trigger';
import { SessionService } from '../session/session.service';
import {
  activeMenuIds,
  activeParentIds,
  chooserQuery,
  MENU_ITEMS,
  menuLink,
  MenuItem,
  visibleMenu,
} from './menu';
import { PageAnnouncer } from './page-announcer';
import { UserMenu } from './user-menu';

/**
 * Application shell: skip link, header (name, group selector for PSA and dealers, user menu), side menu that
 * collapses to a drawer on small screens, the `<main>` content area and a live region that
 * announces page changes.
 *
 * The global search is split in two: the trigger button and the Ctrl/Cmd+K shortcut live here
 * (they only use {@link SearchLauncher}), while the search panel is lazy-loaded with `@defer`.
 * The panel imports the search index, which in turn imports the page constants of the whole
 * backoffice (stats views included); loading it eagerly would bloat the initial bundle. This
 * file must therefore never import the index or the search entries.
 */
@Component({
  selector: 'fc-shell',
  imports: [
    CountBadge,
    GlobalSearch,
    RouterLink,
    RouterOutlet,
    SearchTrigger,
    GroupSelector,
    Icon,
    IconButton,
    TPipe,
    UmDialogs,
    UserMenu,
  ],
  templateUrl: './shell.html',
  styleUrl: './shell.css',
  host: { '(keydown.escape)': 'onEscape()', '(document:keydown)': 'onDocumentKeydown($event)' },
})
export class Shell {
  protected readonly announcer = inject(PageAnnouncer);
  private readonly main = viewChild.required('main', { read: ElementRef });
  private readonly toggle = viewChild.required('toggle', {
    read: ElementRef,
  });
  private readonly drawerClose = viewChild.required('drawerClose', { read: ElementRef });
  private readonly injector = inject(Injector);

  private readonly session = inject(SessionService);
  private readonly menuItems = inject(MENU_ITEMS);
  protected readonly groups = inject(GroupContext);
  private readonly features = inject(GroupFeatures);
  private readonly alerts = inject(SecurityAlerts);
  private readonly i18n = inject(I18nService);
  protected readonly um = inject(UmMode);
  private readonly search = inject(SearchLauncher);

  /** Counter of the activity log entry: the text shown and the one read by screen readers, `null` when there are no new alerts. */
  protected readonly alertBadge = computed(() => {
    const text = this.alerts.badge();
    if (text === null) {
      return null;
    }
    const params = { count: text };
    return {
      text,
      label:
        this.alerts.count() === 1
          ? this.i18n.t('LAYOUT.ALERTS_ONE', params)
          : this.i18n.t('LAYOUT.ALERTS_OTHER', params),
    };
  });

  /** The side menu is offered only to a fully signed-in user (not while a password change is pending). */
  protected readonly showNav = computed(() => this.session.status() === 'authenticated');

  /**
   * Menu entries visible to the current user: filtered by the permissions the server granted and
   * by the features of the working group; the entries that need a working group appear only once
   * one is selected (PSA and dealers), and follow the selection without a reload.
   */
  protected readonly menu = computed(() =>
    visibleMenu(
      this.menuItems,
      (permission) => this.session.can(permission),
      (feature) => this.features.enabled(feature),
      this.session.me()?.role,
      this.groups.groupId() !== null,
    ),
  );

  /** Router link of an entry: group pages point to the working group once there is one. */
  protected link(item: MenuItem): string {
    return menuLink(item, this.groups.groupId());
  }

  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  /**
   * Query of an entry's link: without a working group a group page points to the chooser and
   * carries the page it stands for, so that the choice leads there.
   */
  protected queryOf(item: MenuItem): Record<string, string> | null {
    const carried = this.carriedQuery(item);
    if (carried !== null) {
      return carried;
    }
    return chooserQuery(item, this.groups.groupId());
  }

  /** The parameters of the current URL an entry keeps while the user is in its section (`null` otherwise). */
  private carriedQuery(item: MenuItem): Record<string, string> | null {
    const groupId = this.groups.groupId();
    if (item.carriesQuery === undefined || item.groupPath === undefined || groupId === null) {
      return null;
    }
    const section = `/groups/${groupId}/${item.groupPath.split('/')[0]}`;
    const tree = this.router.parseUrl(this.url());
    const path = this.url().split(/[?#]/)[0]!;
    if (path !== section && !path.startsWith(`${section}/`)) {
      return null;
    }
    const kept = item.carriesQuery.filter((name) => typeof tree.queryParams[name] === 'string');
    return kept.length === 0 ? null : Object.fromEntries(kept.map((n) => [n, tree.queryParams[n]]));
  }

  /** Entries shown as the current page: the most specific match only (see `activeMenuIds`). */
  protected readonly activeIds = computed(() =>
    activeMenuIds(this.menu(), (item) => this.link(item), this.url()),
  );

  /** Entries with children that contain the current page. */
  protected readonly activeParents = computed(() => activeParentIds(this.menu(), this.activeIds()));

  /**
   * Groups the user opened or closed by hand (`true` = open), for the session. Navigating resets the
   * choice of the groups that contain the new page, so they open by themselves.
   */
  private readonly groupChoices = linkedSignal<string, ReadonlyMap<string, boolean>>({
    source: this.url,
    computation: (_url, previous) => {
      const kept = new Map(previous?.value);
      for (const id of untracked(this.activeParents)) {
        kept.delete(id);
      }
      return kept;
    },
  });

  /** Whether a group is shown open: the user's choice, else open when it contains the current page. */
  protected isOpen(id: string): boolean {
    return this.groupChoices().get(id) ?? this.activeParents().has(id);
  }

  /** Opens or closes a group. The click stops here: choosing a group does not close the mobile drawer. */
  protected toggleGroup(id: string, event: Event): void {
    event.stopPropagation();
    const open = !this.isOpen(id);
    this.groupChoices.update((choices) => new Map(choices).set(id, open));
  }

  /** Whether the drawer is open (only meaningful on small screens). */
  protected readonly menuOpen = signal(false);
  /** `inert` value for the page behind the open drawer. */
  protected readonly drawerInert = computed(() => (this.menuOpen() ? '' : null));

  protected toggleMenu(): void {
    if (this.menuOpen()) {
      this.closeMenu();
    } else {
      this.menuOpen.set(true);
      this.focusAfterRender(() => this.drawerClose().nativeElement);
    }
  }

  /** Closes the drawer (if open) and returns the focus to the menu button. */
  protected closeMenu(): void {
    if (this.menuOpen()) {
      this.menuOpen.set(false);
      this.focusAfterRender(() => this.toggle().nativeElement);
    }
  }

  /** A click on the name of the application (seven of them ask for the PIN of the UM mode, one asks to turn it off). */
  protected onBrandClick(): void {
    this.um.brandClick();
  }

  /** Ctrl+K (Cmd+K on Apple platforms) opens the search from anywhere, form fields included. */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    this.search.handleShortcut(event);
  }

  protected onEscape(): void {
    this.closeMenu();
  }

  // The target may be inert or hidden until the view has been re-rendered.
  private focusAfterRender(target: () => HTMLElement): void {
    afterNextRender(() => target().focus(), { injector: this.injector });
  }

  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
}
