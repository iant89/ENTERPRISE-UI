import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { cx } from '../../utilities/cx';
import { cloneTrigger } from '../../utilities/cloneTrigger';
import { Portal } from '../../utilities/Portal';
import { focusElement } from '../../utilities/focus';
import type { Placement } from '../../utilities/types';
import { useControllableState } from '../../hooks/useControllableState';
import { useClickOutside } from '../../hooks/useDismiss';
import { useId } from '../../hooks/useId';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { usePosition } from '../../hooks/usePosition';
import { breakpoints } from '../../tokens';
import { Menu, type MenuEntry } from '../menu';
import floating from '../popover/Floating.module.css';
import styles from './DropdownMenu.module.css';

export interface DropdownMenuProps {
  /** Element that opens the menu (usually a Button or IconButton). */
  trigger: ReactElement;
  /** Items shown in the dropdown menu. */
  items: MenuEntry[];
  /** Called with the id of the chosen item. */
  onAction?: (id: string) => void;
  /** @default 'bottom-start' */
  /** Preferred position relative to the trigger. It flips automatically when there is not enough space. */
  placement?: Placement;
  /**
   * How the menu is shown. `popover` is anchored to the trigger. `sheet` is a bottom sheet over a
   * backdrop, with larger touch targets. `auto` is a popover on larger screens and a sheet on phones.
   * @default 'popover'
   */
  presentation?: 'popover' | 'sheet' | 'auto';
  /** Whether it is open. Providing it makes the open state controlled. */
  open?: boolean;
  /** @default false */
  /** Whether it is open initially when the open state is uncontrolled. */
  defaultOpen?: boolean;
  /** Called with the new open state when the user opens or closes it. */
  onOpenChange?: (open: boolean) => void;
  /** Accessible name for the menu. Defaults to being labelled by the trigger. */
  'aria-label'?: string;
  /** Additional CSS class names for the root element. */
  className?: string;
  /** Direction and language of the portaled menu. */
  dir?: 'ltr' | 'rtl' | 'auto';
  /** BCP 47 language tag for the text, so screen readers pronounce it correctly. */
  lang?: string;
}

/**
 * A button that opens a menu of actions. Opens with click, Enter, Space or
 * the arrow keys; closes with Escape, Tab or an outside click.
 */
export function DropdownMenu({
  trigger,
  items,
  onAction,
  placement = 'bottom-start',
  presentation = 'popover',
  open,
  defaultOpen = false,
  onOpenChange,
  'aria-label': ariaLabel,
  className,
  dir,
  lang,
}: DropdownMenuProps) {
  const [isOpen, setOpen] = useControllableState(open, defaultOpen, onOpenChange);
  const [focusTarget, setFocusTarget] = useState<'first' | 'last'>('first');
  const triggerRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId(undefined, 'menu');
  const triggerId = (trigger.props as { id?: string }).id ?? `${id}-trigger`;
  const phone = useMediaQuery(`(max-width: ${breakpoints.sm - 0.02}px)`);
  const asSheet = presentation === 'sheet' || (presentation === 'auto' && phone);
  const { style } = usePosition({ open: isOpen, anchorRef: triggerRef, floatingRef: menuRef, placement });

  useClickOutside([triggerRef, menuRef], () => setOpen(false), isOpen);

  const openWith = (target: 'first' | 'last') => {
    setFocusTarget(target);
    setOpen(true);
  };

  return (
    <>
      {cloneTrigger(trigger, triggerRef, {
        id: triggerId,
        'aria-haspopup': 'menu',
        'aria-expanded': isOpen,
        'aria-controls': isOpen ? id : undefined,
        onClick: () => (isOpen ? setOpen(false) : openWith('first')),
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            openWith('first');
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            openWith('last');
          } else if (event.key === 'Escape' && isOpen) {
            event.preventDefault();
            setOpen(false);
          }
        },
      })}
      {isOpen && (
        <Portal>
          {asSheet && <div className={styles.backdrop} data-eui-menu-backdrop="" aria-hidden="true" />}
          <Menu
            ref={menuRef}
            dir={dir}
            lang={lang}
            id={id}
            items={items}
            autoFocus={focusTarget}
            aria-label={ariaLabel}
            aria-labelledby={ariaLabel ? undefined : triggerId}
            className={cx(asSheet ? styles.sheet : floating.floating, className)}
            style={asSheet ? undefined : style}
            onAction={onAction}
            onClose={(reason) => {
              setOpen(false);
              if (reason !== 'tab') focusElement(triggerRef.current);
            }}
          />
        </Portal>
      )}
    </>
  );
}
