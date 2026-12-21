import { Transform } from 'class-transformer';

/** Trim chuỗi đầu vào (bỏ qua giá trị không phải string). Chuỗi rỗng sau trim -> `''`. */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/** Trim chuỗi; nếu rỗng sau trim thì chuyển thành `null` (dùng cho field optional, vd: location). */
export const TrimToNull = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  );
