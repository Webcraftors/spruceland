import { accountGuides } from "./guides/account";
import { adminGuides } from "./guides/admin";
import { financeGuides } from "./guides/finance";
import { operationsGuides } from "./guides/operations";
import { sharedGuides } from "./guides/shared";
import { technicianGuides } from "./guides/technician";
import type { Guide } from "./types";

/** Every guide STGL staff can be shown. Loaded with import(), so it stays out of the main bundle. */
export const guides: Guide[] = [...operationsGuides, ...technicianGuides, ...financeGuides, ...adminGuides, ...sharedGuides, ...accountGuides].filter((g) => g.audience.includes("staff"));
