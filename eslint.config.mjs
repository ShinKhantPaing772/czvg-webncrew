import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = defineConfig([
  ...nextVitals,
  {
    // Temporary: eslint-config-next 16 turns these new React Hooks rules on as
    // errors, and code written before the upgrade still trips them. Fix the
    // reported places, then remove this override.
    rules: {
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  {
    rules: {
      // Next.js 16 compiles a model field without `declare` into a real class
      // field, which hides the value Sequelize loaded from the database.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ClassDeclaration[superClass.name='Model'] > ClassBody > PropertyDefinition[declare!=true][static!=true]",
          message: "Sequelize model fields need `declare`, or their database values are lost in the build.",
        },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "node_modules/**",
    ".pnpm-store/**",
    ".claude/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
