import { useRef, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { Sheet, Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { Icon, type IconName } from '../../chat/ui/icons';

/** iOS red for delete buttons and delete text (decision 1); not the deadline red. */
export const RED: string = colors.destructive;

/*
 * iOS Safari: a long press on a card would select text or open the callout (and cancel the press),
 * and a sideways drag would be taken as the page's own pan. Cards opt out of both; vertical
 * scrolling stays with the browser.
 */
if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('ml-swipe-css')) {
  const el = document.createElement('style');
  el.id = 'ml-swipe-css';
  el.textContent = '[data-testid="inbox-card"],[data-testid="trash-row"]{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;touch-action:pan-y}';
  document.head.appendChild(el);
}

export interface ConfirmSpec {
  title: string;
  lines: string[];
  confirm: string;
  /** A warning line (amber), e.g. 「这些条目会被忽略，不能恢复」. */
  warn?: string;
  onConfirm: () => void | Promise<void>;
}

/** D3: the system-style alert. Title, what goes, where it can come back from; 取消 and a red action. */
export function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec | null; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Modal visible={!!spec} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.dim}>
        {spec && (
          <View style={styles.alert} testID="del-alert">
            <Text size="lg" weight="semibold" align="center" tight>
              {spec.title}
            </Text>
            {spec.lines.map((l, i) => (
              <Text key={i} size="sm" color="textSecondary" align="center">
                {l}
              </Text>
            ))}
            {spec.warn && (
              <Text size="sm" color="warning" align="center">
                {spec.warn}
              </Text>
            )}
            <View style={styles.alertBtns}>
              <Pressable accessibilityRole="button" onPress={onClose} style={styles.alertBtn} testID="del-cancel">
                <Text size="md" weight="medium">
                  {t('common.cancel')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  void spec.onConfirm();
                }}
                style={[styles.alertBtn, styles.alertSep]}
                testID="del-confirm"
              >
                <Text size="md" weight="semibold" style={{ color: RED }}>
                  {spec.confirm}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

export interface MenuRow {
  label: string;
  onPress: () => void;
  danger?: boolean;
  testID?: string;
}

/** D2: the long-press menu. Safe actions first; dangerous ones below a divider, in red. */
export function ActionMenu({ open, title, rows, onClose }: { open: boolean; title?: string; rows: MenuRow[]; onClose: () => void }) {
  const safe = rows.filter((r) => !r.danger);
  const danger = rows.filter((r) => r.danger);
  const row = (r: MenuRow) => (
    <Pressable
      key={r.label}
      accessibilityRole="button"
      testID={r.testID}
      onPress={() => {
        onClose();
        r.onPress();
      }}
      style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
    >
      <Text size="md" style={r.danger ? { color: RED } : undefined}>
        {r.label}
      </Text>
    </Pressable>
  );
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <View>
        {safe.map(row)}
        {danger.length > 0 && <View style={styles.divider} />}
        {danger.map(row)}
      </View>
    </Sheet>
  );
}

export interface SwipeAction {
  label: string;
  icon: IconName;
  tone: 'red' | 'grey';
  onPress: () => void;
  testID?: string;
}

let openRow: { close: () => void } | null = null;
let swipedAt = 0;
const swiped = () => {
  swipedAt = Date.now();
};

/** D1: a row that slides left to show its actions. Only one row is open at a time. */
export function SwipeRow({ actions, children }: { actions: SwipeAction[]; children: ReactNode }) {
  const ref = useRef<{ close: () => void } | null>(null);
  if (actions.length === 0) return <>{children}</>;
  return (
    <Swipeable
      ref={ref as never}
      friction={1.5}
      rightThreshold={40}
      overshootRight={false}
      onSwipeableOpenStartDrag={swiped}
      onSwipeableCloseStartDrag={swiped}
      onSwipeableWillClose={swiped}
      onSwipeableClose={() => {
        if (openRow === ref.current) openRow = null;
      }}
      onSwipeableWillOpen={() => {
        swiped();
        if (openRow && openRow !== ref.current) openRow.close();
        openRow = ref.current;
      }}
      renderRightActions={() => (
        <View style={styles.actions}>
          {actions.map((a) => (
            <Pressable
              key={a.label}
              accessibilityRole="button"
              testID={a.testID}
              onPress={() => {
                ref.current?.close();
                a.onPress();
              }}
              style={[styles.action, { backgroundColor: a.tone === 'red' ? RED : colors.textSecondary }]}
            >
              <Icon name={a.icon} size={22} color={colors.textInverse} />
              <Text size="sm" weight="semibold" color="textInverse">
                {a.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    >
      {children}
    </Swipeable>
  );
}

/**
 * Closes whichever row is slid open. True when the tap should go no further: a row was open (the
 * tap only closes it), or the tap is the click a mouse drag ends with on web.
 */
export function closeOpenRow(): boolean {
  if (Date.now() - swipedAt < 500) return true;
  const was = !!openRow;
  openRow?.close();
  openRow = null;
  return was;
}

const styles = StyleSheet.create({
  dim: { flex: 1, backgroundColor: colors.scrim, alignItems: 'center', justifyContent: 'center', padding: space[8] },
  alert: { width: '100%', maxWidth: 300, backgroundColor: colors.bg, borderRadius: 14, paddingTop: space[5], paddingHorizontal: space[4], gap: space[2], overflow: 'hidden' },
  alertBtns: { flexDirection: 'row', marginTop: space[3], marginHorizontal: -space[4], borderTopWidth: 1, borderTopColor: colors.border },
  alertBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: space[3] },
  alertSep: { borderLeftWidth: 1, borderLeftColor: colors.border },
  menuRow: { minHeight: 48, justifyContent: 'center', paddingVertical: space[2] },
  pressed: { backgroundColor: colors.hover },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: space[1] },
  actions: { flexDirection: 'row', gap: space[2], paddingLeft: space[2] },
  action: { width: 76, borderRadius: 16, alignItems: 'center', justifyContent: 'center', gap: space[1] },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, padding: space[4], gap: space[2], backgroundColor: colors.textInverse },
});
