// eslint-config-next hiện lỗi tương thích flat-config (circular JSON) ở bản
// Next 16 / ESLint 9 đang dùng trong dự án này, nên dùng thẳng
// typescript-eslint thay vì compat shim của Next. App này là headless API
// (không có component React) nên không cần rule React/JSX.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: ["drizzle/**", ".next/**", "node_modules/**"],
  },
);
