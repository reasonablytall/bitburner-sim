// The simulator starts already in a gang; createGang only checks that there isn't one yet.
import { Player } from "./player";
export function canCreateGang(_faction: string): { success: boolean; message: string } {
  if (Player.gang) return { success: false, message: "You are already in a gang." };
  return { success: true, message: "" };
}
