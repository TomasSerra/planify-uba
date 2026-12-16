import { useEffect } from "react";
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { Home } from "./pages/Home";
import { Favoritos } from "./pages/Favoritos";
import { Amigos } from "./pages/Amigos";
import { Grupo } from "./pages/Grupo";
import { InvitacionDialog } from "./components/amigos/InvitacionDialog";
import { InvitacionGrupoDialog } from "./components/grupos/InvitacionGrupoDialog";
import { PlanesEstudio } from "./pages/PlanesEstudio";
import { Catedras } from "./pages/Catedras";
import { CatedraReviews } from "./pages/CatedraReviews";
import { Terminos } from "./pages/Terminos";
import { Privacidad } from "./pages/Privacidad";
import { Arrepentimiento } from "./pages/Arrepentimiento";
import { PaywallProvider } from "./components/PaywallProvider";
import { CareerProvider } from "./components/CareerProvider";
import { AppLayout } from "./components/AppLayout";

// Resetea el scroll al tope en cada cambio de ruta: React Router conserva la
// posición por defecto (ej: entrar a una cátedra desde /recomendaciones).
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

// Un grupo por instancia: al pasar de un grupo a otro se desmonta la página, así
// el autosave pendiente de uno (`useMiEstado`) no se manda con el estado del otro
// y no quedan resultados ni diálogos del anterior.
function GrupoPorId() {
  const { id } = useParams();
  return <Grupo key={id} />;
}

export default function App() {
  return (
    <PaywallProvider>
      <CareerProvider>
        <ScrollToTop />
        <AppLayout>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/favoritos" element={<Favoritos />} />
            <Route path="/amigos" element={<Amigos />} />
            <Route path="/amigos/grupos" element={<Amigos />} />
            <Route path="/amigos/solicitudes" element={<Amigos />} />
            <Route path="/grupos/:id" element={<GrupoPorId />} />
            <Route
              path="/i/:code"
              element={
                <>
                  <Home />
                  <InvitacionDialog />
                </>
              }
            />
            <Route
              path="/g/:code"
              element={
                <>
                  <Home />
                  <InvitacionGrupoDialog />
                </>
              }
            />
            <Route path="/planes-estudio" element={<PlanesEstudio />} />
            <Route path="/recomendaciones" element={<Catedras />} />
            <Route
              path="/catedras"
              element={<Navigate to="/recomendaciones" replace />}
            />
            <Route path="/catedras/:catedraId" element={<CatedraReviews />} />
            <Route path="/terminos" element={<Terminos />} />
            <Route path="/privacidad" element={<Privacidad />} />
            <Route path="/arrepentimiento" element={<Arrepentimiento />} />
            {/* MP redirige acá tras éxito o falla. Home detecta la ruta, abre el
              dialog correspondiente, y limpia la URL a "/". */}
            <Route path="/pago-exitoso" element={<Home />} />
            <Route path="/pago-error" element={<Home />} />
          </Routes>
        </AppLayout>
      </CareerProvider>
    </PaywallProvider>
  );
}
