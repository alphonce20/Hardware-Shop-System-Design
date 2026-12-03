import { useOutletContext } from "react-router-dom";
import type { Branch, Profile } from "../lib/database.types";

export interface WorkspaceContext {
  profile: Profile;
  branches: Branch[];
  selectedBranchId: string | null;
  setSelectedBranchId: (branchId: string | null) => void;
}

export function useWorkspace(): WorkspaceContext {
  return useOutletContext<WorkspaceContext>();
}
