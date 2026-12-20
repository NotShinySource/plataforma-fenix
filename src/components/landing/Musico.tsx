import Image from "next/image";

/** Figuras del logo de Calambanda, recortadas para decorar la Landing. */
const MUSICOS = {
  saxo: { ancho: 254, alto: 390 },
  contrabajo: { ancho: 324, alto: 464 },
  tambor: { ancho: 304, alto: 420 },
  trompeta: { ancho: 286, alto: 484 },
} as const;

/** Adorno sin contenido: los lectores de pantalla lo omiten. */
export function Musico({ nombre, className = "" }: { nombre: keyof typeof MUSICOS; className?: string }) {
  const { ancho, alto } = MUSICOS[nombre];
  return (
    <Image
      src={`/imagenes/inicio/musicos/${nombre}.webp`}
      alt=""
      width={ancho}
      height={alto}
      className={`pointer-events-none w-auto select-none opacity-35 oscuro:opacity-60 ${className}`}
    />
  );
}
