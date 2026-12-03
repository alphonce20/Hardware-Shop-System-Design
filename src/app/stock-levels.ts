import { useQuery } from "@tanstack/react-query";
import type { StockLevelRecord } from "../lib/database.types";
import { supabase } from "../lib/supabase";

// One shared query so the sidebar badge, alerts page and threshold edits stay in sync.
export const STOCK_LEVELS_KEY = ["stock-levels"] as const;

export function useStockLevels() {
  return useQuery({
    queryKey: STOCK_LEVELS_KEY,
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.rpc("get_stock_levels", { p_branch_id: null });
      if (error) throw error;
      return data as StockLevelRecord[];
    },
    refetchInterval: 60_000,
  });
}
