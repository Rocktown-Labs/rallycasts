import { SafeAreaView as SafeAreaContextView } from "react-native-safe-area-context";
import { withUniwind } from "uniwind";

/**
 * The safe-area-context view, wired up for `className`. Uniwind styles React
 * Native's own components only, so without this wrapper classes like
 * `flex-1 bg-background` are dropped and the screen shrinks to its header.
 */
export const SafeAreaView = withUniwind(SafeAreaContextView);
