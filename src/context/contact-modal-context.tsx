"use client";

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  eventoContactoAbierto,
  type AperturaContacto,
  type PuntoEntrada,
} from "@/lib/gtm";

type ContactModalContextValue = {
  isOpen: boolean;
  /** Datos de la última apertura; null si el modal no se ha abierto aún. */
  apertura: AperturaContacto | null;
  /** `pagina` solo hace falta si no es la actual (ver AbrirContactoDesdeUrl). */
  open: (punto: PuntoEntrada, pagina?: string) => void;
  close: () => void;
};

const ContactModalContext = createContext<ContactModalContextValue | null>(null);

export function ContactModalProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [apertura, setApertura] = useState<AperturaContacto | null>(null);
  /* Con el modal abierto aún se puede llegar con el teclado a los botones de
     detrás: volver a pulsarlos no es otra apertura. */
  const abierto = useRef(false);

  const open = useCallback((punto: PuntoEntrada, pagina?: string) => {
    if (abierto.current) return;
    abierto.current = true;
    const nueva: AperturaContacto = {
      punto_entrada: punto,
      pagina_apertura: pagina ?? window.location.pathname,
    };
    setApertura(nueva);
    setIsOpen(true);
    eventoContactoAbierto(nueva);
  }, []);

  const close = useCallback(() => {
    abierto.current = false;
    setIsOpen(false);
  }, []);

  return (
    <ContactModalContext.Provider value={{ isOpen, apertura, open, close }}>
      {children}
    </ContactModalContext.Provider>
  );
}

export function useContactModal() {
  const ctx = useContext(ContactModalContext);
  if (!ctx) {
    throw new Error("useContactModal must be used within a ContactModalProvider");
  }
  return ctx;
}
