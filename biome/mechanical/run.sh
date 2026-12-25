#!/bin/sh
# 기계적 고침을 처음부터 다시 만든다. 레포 루트에서 돌린다.
here=$(dirname "$0")
git grep -lE '_generated/(api|dataModel|server)"' -- '*.ts' '*.tsx' | xargs perl -pi -e 's#(_generated/(?:api|dataModel|server))"#$1.js"#g'
pnpm exec biome check --write >/dev/null 2>&1
for rule in useBlockStatements useTemplate useReadonlyClassProperties useConsistentBuiltinInstantiation; do
  pnpm exec biome lint --only=style/$rule --write --unsafe >/dev/null 2>&1
done
git ls-files '*.ts' '*.tsx' ':!e2e/android.ts' ':!src/lib/newest-tasks.ts' ':!convex/_generated' | xargs pnpm exec biome lint --only=style/useConsistentMethodSignatures --write --unsafe >/dev/null 2>&1
git ls-files '*.ts' '*.tsx' ':!src/lib/__tests__/newest-tasks.test.ts' ':!convex/_generated' | xargs pnpm exec biome lint --only=style/useConsistentTypeDefinitions --write --unsafe >/dev/null 2>&1
for i in 1 2 3 4; do node "$here/codemod.mjs" && break; done
pnpm exec biome check --write >/dev/null 2>&1
exit 0
