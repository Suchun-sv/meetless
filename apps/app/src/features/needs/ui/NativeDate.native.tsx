/** 选截止's date on iOS: the system compact date picker (web uses the browser's date input instead). */
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import type { IsoDate } from '@meetless/core';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function NativeDate({ value, onChange, minimum, locale, testID }: { value: IsoDate | null; onChange: (due: IsoDate) => void; minimum?: IsoDate; locale?: string; testID?: string }) {
  const at = (d: IsoDate) => new Date(`${d}T12:00:00`);
  return (
    <DateTimePicker
      testID={testID}
      mode="date"
      display="compact"
      locale={locale}
      value={value ? at(value) : new Date()}
      minimumDate={minimum ? at(minimum) : undefined}
      onChange={(e: DateTimePickerEvent, d?: Date) => {
        if (e.type === 'set' && d) onChange(iso(d));
      }}
    />
  );
}
