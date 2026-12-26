import { createContext, useContext } from 'react';

/** For own parts inside a `Menu`: closes it, the focus returns to its button. */
export const MenuContext = createContext<() => void>(() => {});
export const useMenu = () => useContext(MenuContext);
