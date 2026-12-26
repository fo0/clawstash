import { ahead } from './ahead';
import App from './App';
import { dropOldKeys } from './oldKeys';

// Before React draws the shell: the address says what else is needed.
ahead();
dropOldKeys();

/** The GUI with its style sheets, loaded by `src/app/Gui.tsx`. */
export default App;
