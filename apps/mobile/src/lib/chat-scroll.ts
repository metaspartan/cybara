import { CHAT_FOLLOW_THRESHOLD_PX, isChatNearBottom } from "cybara-shared/chat-scroll-follow";

interface ChatScrollEvent {
  nativeEvent: {
    contentOffset: { y: number };
    contentSize: { height: number };
    layoutMeasurement: { height: number };
  };
}

interface ChatScrollScheduler {
  request: (callback: () => void) => number;
  cancel: (id: number) => void;
}

export class MobileChatScrollController {
  private following = true;
  private interacting = false;
  private frame: number | null = null;

  constructor(
    private scrollToEnd: () => void,
    private scheduler: ChatScrollScheduler,
    private onFollowingChange?: (following: boolean) => void
  ) {}

  private setFollowing(next: boolean): void {
    if (this.following === next) return;
    this.following = next;
    this.onFollowingChange?.(next);
  }

  private cancelPendingScroll(): void {
    if (this.frame === null) return;
    this.scheduler.cancel(this.frame);
    this.frame = null;
  }

  readonly onContentSizeChange = (): void => {
    if (!this.following || this.interacting || this.frame !== null) return;
    this.frame = this.scheduler.request(() => {
      this.frame = null;
      if (this.following && !this.interacting) this.scrollToEnd();
    });
  };

  readonly onScrollBeginDrag = (): void => {
    this.interacting = true;
    this.setFollowing(false);
    this.cancelPendingScroll();
  };

  readonly onScrollEndDrag = ({ nativeEvent }: ChatScrollEvent): void => {
    if (!this.interacting) return;
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    this.interacting = false;
    const nextFollowing =
      [contentOffset.y, contentSize.height, layoutMeasurement.height].every(Number.isFinite) &&
      isChatNearBottom(
        {
          scrollTop: contentOffset.y,
          scrollHeight: contentSize.height,
          clientHeight: layoutMeasurement.height,
        },
        CHAT_FOLLOW_THRESHOLD_PX
      );
    this.setFollowing(nextFollowing);
    if (this.following) this.onContentSizeChange();
  };

  readonly followLatest = (): void => {
    this.interacting = false;
    this.setFollowing(true);
    this.onContentSizeChange();
  };

  readonly dispose = (): void => {
    this.cancelPendingScroll();
  };
}
