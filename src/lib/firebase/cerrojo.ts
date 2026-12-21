import "server-only";
import { FieldValue, type DocumentReference, type Transaction } from "firebase-admin/firestore";
import { dbAdmin } from "@/lib/firebase/admin";

/**
 * Cerrojos para las validaciones del tipo "revisar y después escribir" (un
 * nombre que no se repite, un solo titular por elenco). Una consulta dentro
 * de una transacción no impide que otra transacción cree en paralelo un
 * documento que esa consulta habría encontrado. Si las dos leen y escriben
 * el mismo documento de cerrojo, Firestore las ejecuta de a una: la segunda
 * vuelve a leer con lo que dejó la primera.
 *
 * La colección `cerrojos` solo la usa el servidor; las reglas no la abren al
 * navegador.
 */
export function referenciaCerrojo(nombre: string): DocumentReference {
  return dbAdmin.collection("cerrojos").doc(nombre);
}

/**
 * Lee el cerrojo dentro de la transacción. Va antes que cualquier escritura,
 * porque una transacción de Firestore hace todas sus lecturas primero.
 */
export async function leerCerrojo(transaccion: Transaction, nombre: string): Promise<DocumentReference> {
  const referencia = referenciaCerrojo(nombre);
  await transaccion.get(referencia);
  return referencia;
}

/** Escribe el cerrojo para que otra transacción que lo leyó deba reintentar. */
export function marcarCerrojo(transaccion: Transaction, referencia: DocumentReference): void {
  transaccion.set(referencia, { fecha: FieldValue.serverTimestamp() });
}
