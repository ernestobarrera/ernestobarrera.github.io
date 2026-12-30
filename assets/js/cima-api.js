/**
 * CIMA API Client - MedCheck
 * Cliente para interactuar con la API REST de CIMA (AEMPS)
 * Documentación: https://sede.aemps.gob.es/docs/CIMA-REST-API_1_19.pdf
 */

class CimaAPI {
    // Versión del diccionario ATC local (actualizar al modificar ATC_CATEGORIES)
    static ATC_VERSION = '2024.12';
    static ATC_LAST_UPDATE = '2024-12-16';

    // Cuánto se espera a CIMA antes de darlo por caído. Ver `_request`.
    static REQUEST_TIMEOUT_MS = 15000;

    // Tope de páginas de 200 en una búsqueda por ATC. Solo se piden las que CIMA declara, así que
    // subirlo no cuesta nada hasta que un grupo crece. Con 10 (2.000 filas), C09 sin la casilla
    // «Comercializado» quedaba a 30 filas del corte (1.970, medido el 12/11/2026) y, desde que
    // `searchByATC` coteja contra el total declarado, ese corte haría fallar el grupo entero.
    static ATC_MAX_PAGINAS = 20;

    // Tope de páginas de 200 para la lista de problemas de suministro (919 filas el 12/11/2026).
    static SUMINISTRO_MAX_PAGINAS = 10;
    // Tramo de la «foto» común de las páginas de suministro. Ver `getSuministro`.
    static SUMINISTRO_FOTO_MS = 10 * 60 * 1000;

    constructor() {
        // Configuración de proxies
        // Opción 1: Proxy público CORS (para desarrollo/pruebas)
        this.corsProxy = 'https://corsproxy.io/?';

        // Opción 2: Tu propio Cloudflare Worker (recomendado para producción)
        // Desplegado en Cloudflare Workers el 2025-12-19
        this.cloudflareProxy = 'https://medcheck-proxy.medtools.workers.dev';

        // URL base de CIMA
        this.cimaURL = 'https://cima.aemps.es/cima/rest';

        // Usar proxy CORS por defecto para desarrollo local
        this.useProxy = true;

        // Cache para optimizar consultas repetidas
        this.cache = new Map();
        this.CACHE_DURATION = 1000 * 60 * 30; // 30 minutos

        // Flag de estado de conexión
        this.isOnline = true;

        // Precarga (no bloqueante) de la ontología clínica externalizada. Estará lista mucho antes
        // de que el usuario navegue a "Indicaciones" y teclee; la búsqueda real la espera igualmente.
        this._loadClinicalOntology();
    }

    /**
     * Carga la ontología clínica (indicaciones → ATC) desde el JSON externo y la vuelca en
     * `CimaAPI.CLINICAL_DICTIONARY` (fuente que leen búsqueda, autocomplete, sugerencias y cobertura).
     * Una sola vez. Si no carga, el dict queda vacío, `_clinicalOntologyFallo` lo dice y la siguiente
     * llamada vuelve a pedirlo: `searchByIndication` no puede contar un fallo como «no reconocido».
     * Ampliable: editar assets/data/clinical-ontology.json y subir el `?v=`.
     */
    async _loadClinicalOntology(url = 'assets/data/clinical-ontology.json?v=20261229a') {
        if (this._clinicalOntologyLoaded) return CimaAPI.CLINICAL_DICTIONARY;
        if (this._clinicalOntologyLoading) return this._clinicalOntologyLoading;
        this._clinicalOntologyLoading = fetch(url, { cache: 'force-cache' })
            .then(r => (r.ok ? r.json() : null))
            .then(data => {
                const terms = data?.terms;
                if (!terms || typeof terms !== 'object') throw new Error('Diccionario de indicaciones sin términos');
                CimaAPI.CLINICAL_DICTIONARY = terms;
                this._clinicalOntologyLoaded = true;
                this._clinicalOntologyFallo = false;
                return CimaAPI.CLINICAL_DICTIONARY;
            })
            .catch(() => {
                this._clinicalOntologyFallo = true;
                this._clinicalOntologyLoading = null;
                return CimaAPI.CLINICAL_DICTIONARY;
            });
        return this._clinicalOntologyLoading;
    }

    /**
     * Índice inverso de la ontología clínica: código ATC → términos desde los que se llega a él.
     *
     * La ontología se escribió para ir en un solo sentido (indicación → códigos ATC, para buscar
     * medicamentos). Leerla al revés responde la pregunta contraria, que es la que le falta a la
     * capa de utilización: delante de un código ATC, qué se busca cuando se busca esto.
     *
     * QUÉ AFIRMA, y es menos de lo que parece. Un término aparece aquí porque su universo de
     * búsqueda INCLUYE este código, no porque el código esté indicado para ese cuadro. La
     * indicación autorizada vive en la sección 4.1 de la ficha técnica y no se sustituye desde
     * aquí. Por eso la UI lo rotula «se llega aquí buscando», nunca «indicado para».
     *
     * Se excluyen los términos `needsSection41Filter`: en esos el código ATC por sí solo NO
     * delimita la indicación —hace falta además filtrar por el texto de la 4.1—, así que
     * atribuirlos a un grupo entero afirmaría de más justo donde la propia ontología avisa de
     * que no puede.
     *
     * La herencia va solo hacia abajo: C10AA05 hereda los términos de C10 y de C10AA, pero C10
     * no recoge los de sus hijos. Al revés, un nodo alto acumularía decenas de términos y el
     * resultado sería ruido, no contexto.
     */
    indicacionesDeATC(atc, { max = 6 } = {}) {
        const code = String(atc || '').trim().toUpperCase();
        if (!code) return [];

        if (!this._ontologiaInversa) {
            const porPrefijo = new Map();
            for (const [termino, datos] of Object.entries(CimaAPI.CLINICAL_DICTIONARY || {})) {
                if (datos?.status === 'needsSection41Filter') continue;
                const codigos = Array.isArray(datos?.atc) ? datos.atc : (datos?.atc ? [datos.atc] : []);
                // Criba parcial (`section41Filter.atcScope`, 22/11/2026): esos códigos solo entran
                // por su 4.1, así que tampoco se le atribuyen enteros a la entrada. El resto sí.
                const filtro = datos?.section41Filter || datos?.sectionFilter;
                const cribados = (Array.isArray(filtro?.atcScope) ? filtro.atcScope : []).map(a => String(a).toUpperCase());
                for (const prefijo of codigos) {
                    const p = String(prefijo).toUpperCase();
                    if (cribados.some(c => p.startsWith(c))) continue;
                    if (!porPrefijo.has(p)) porPrefijo.set(p, []);
                    porPrefijo.get(p).push(termino);
                }
            }
            this._ontologiaInversa = porPrefijo;
        }

        const vistos = new Set();
        const hits = [];
        // De lo más específico a lo más general: `C10AA` antes que `C10`. El primer término que
        // menciona un grupo estrecho describe mejor para qué se usa que el que abarca la clase.
        const prefijos = [...this._ontologiaInversa.keys()]
            .filter(p => code.startsWith(p))
            .sort((a, b) => b.length - a.length);
        for (const p of prefijos) {
            for (const termino of this._ontologiaInversa.get(p)) {
                if (vistos.has(termino)) continue;
                vistos.add(termino);
                hits.push({ termino, prefijo: p, exacto: p === code });
                if (hits.length >= max) return hits;
            }
        }
        return hits;
    }

    /**
     * Obtiene la URL base con proxy si es necesario
     */
    get baseURL() {
        if (this.cloudflareProxy) {
            return this.cloudflareProxy;
        }
        if (this.useProxy) {
            return this.corsProxy + encodeURIComponent(this.cimaURL);
        }
        return this.cimaURL;
    }

    /**
     * Construye URL completa para una petición
     */
    buildURL(endpoint) {
        if (this.cloudflareProxy) {
            return `${this.cloudflareProxy}${endpoint}`;
        }
        if (this.useProxy) {
            return this.corsProxy + encodeURIComponent(this.cimaURL + endpoint);
        }
        return this.cimaURL + endpoint;
    }

    /**
     * Configura el proxy de Cloudflare (desactiva el proxy CORS público)
     */
    setCloudflareProxy(url) {
        this.cloudflareProxy = url;
        this.useProxy = false;
        console.log('🔌 Cloudflare Proxy configurado:', url);
    }

    /**
     * Desactiva todos los proxies (intentar conexión directa)
     */
    disableProxy() {
        this.useProxy = false;
        this.cloudflareProxy = null;
        console.log('🔌 Proxies desactivados, conexión directa');
    }


    /**
     * Wrapper genérico para peticiones con manejo de errores y cache
     *
     * TIMEOUT, desde el 2026-10-05. Hasta hoy NINGUNA llamada a CIMA lo tenía: un `fetch` sin
     * `signal` espera lo que decida el navegador, que son minutos. Y CIMA se cuelga: medido ese
     * día, 5 de 40 búsquedas por principio activo no respondieron en 25 s, y 3 de esas 5 fueron
     * CONTRA `cima.aemps.es` DIRECTAMENTE, sin pasar por el Worker — no es Cloudflare, es la
     * fuente. El mismo episodio lo cazó el watchdog esa mañana con `/health` en verde.
     *
     * Sin corte, el síntoma era un spinner girando sin decir nada. En una pantalla de consulta,
     * «no sé si está tardando o se ha roto» es peor que un error honesto: quien la usa necesita
     * saber cuándo dejar de esperar y abrir la ficha en CIMA.
     *
     * 15 s, no los 8 s de las capas auxiliares, porque este es el camino principal: el p95 medido
     * contra CIMA es 1,9 s, así que quedan ocho veces de margen para una conexión mala antes de
     * cortar una petición que iba a llegar. `options.timeoutMs` lo ajusta quien llame.
     */
    async _request(endpoint, options = {}, useCache = true) {
        const { timeoutMs = CimaAPI.REQUEST_TIMEOUT_MS, limitador = null, ...fetchOptions } = options;
        const cacheKey = `${fetchOptions.method || 'GET'}:${endpoint}`;

        // LIMITADOR (R5, 22/11/2026): si la petición forma parte de una búsqueda con presupuesto,
        // espera turno ANTES de salir y lo devuelve al terminar, salga bien o mal. El corte por
        // tiempo de 15 s se arma DESPUÉS de conseguir el turno (en la llamada interior): esperar
        // en la cola no puede gastar el tiempo de la petición. Una caché válida no espera turno.
        if (limitador) {
            const enCache = useCache && !!fetchOptions.headers?.['X-MC-Autocomplete'] && this._hasValidCache(cacheKey);
            if (!enCache) {
                await limitador.adquirir(fetchOptions.signal);
                try {
                    return await this._request(endpoint, { ...options, limitador: null }, useCache);
                } finally {
                    limitador.soltar();
                }
            }
        }

        // Las peticiones primarias (sin X-MC-Autocomplete) siempre van a red
        // para que el Worker registre la analítica. Las secundarias usan caché.
        const isTracked = !fetchOptions.headers?.['X-MC-Autocomplete'];
        const canUseCache = useCache && !isTracked;

        if (canUseCache && this._hasValidCache(cacheKey)) {
            console.log('📦 Cache hit:', endpoint);
            return this.cache.get(cacheKey).data;
        }

        const url = this.buildURL(endpoint);

        // Si quien llama ya traía su propio `signal`, manda el primero que dispare: el corte por
        // tiempo no puede pisar una cancelación deliberada (una búsqueda que el usuario sustituye
        // por otra), ni al revés.
        //
        // La guarda de `AbortSignal` no es por navegadores viejos —lo soportan todos los que
        // ejecutan esta app— sino por el sandbox `vm` de los bancos, que monta un global mínimo.
        // Sin ella, meter un timeout aquí rompería cualquier banco que llegue a `_request`.
        const puedeCortar = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
        const timeoutSignal = puedeCortar ? AbortSignal.timeout(timeoutMs) : null;
        const signal = (timeoutSignal && fetchOptions.signal && AbortSignal.any)
            ? AbortSignal.any([fetchOptions.signal, timeoutSignal])
            : (fetchOptions.signal || timeoutSignal || undefined);

        try {
            const response = await fetch(url, {
                ...fetchOptions,
                signal,
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    ...(window._mcCurrentView    ? { 'X-MC-View':    window._mcCurrentView }    : {}),
                    ...(window._mcActiveContexts ? { 'X-MC-Context': window._mcActiveContexts } : {}),
                    ...(window._mcSource         ? { 'X-MC-Source':  window._mcSource }         : {}),
                    ...fetchOptions.headers
                }
            });

            if (!response.ok) {
                throw new Error(`API Error: ${response.status} ${response.statusText}`);
            }

            const contentType = response.headers.get('content-type');
            // CIMA puede devolver 204 No Content (medicamento histórico no expuesto en CIMA REST,
            // aunque siga en el Nomenclátor de Prescripción). Tratarlo como caso de negocio,
            // no como crash del parser JSON.
            if (response.status === 204) {
                const err = new Error('CIMA no expone este medicamento en su catálogo activo (HTTP 204)');
                err.code = 'NO_CONTENT';
                err.status = 204;
                throw err;
            }
            const rawText = await response.text();
            if (!rawText) {
                const err = new Error('CIMA devolvió respuesta vacía');
                err.code = 'NO_CONTENT';
                err.status = response.status;
                throw err;
            }
            let data;
            if (!options.forceText && contentType && contentType.includes('application/json')) {
                data = JSON.parse(rawText);
            } else {
                data = rawText;
            }

            // Guardar en cache
            if (useCache) {
                this._setCache(cacheKey, data);
            }

            this.isOnline = true;
            return data;

        } catch (error) {
            // Plazo total de la búsqueda agotado (`_presupuestoPeticiones`): ya viene con
            // `code: 'TIMEOUT'` y su propio mensaje; no es «esta petición tardó 15 s».
            if (error?.presupuesto) throw error;
            // `AbortSignal.timeout` lanza TimeoutError, NO AbortError: es nuestro corte, no una
            // cancelación de quien llama, y tiene que distinguirse para que la UI pueda decir
            // «CIMA no responde» en vez de un error genérico de red.
            if (error.name === 'TimeoutError') {
                const err = new Error(`CIMA no respondió en ${Math.round(timeoutMs / 1000)} s`);
                err.code = 'TIMEOUT';
                err.endpoint = endpoint;
                this.isOnline = false;
                console.warn('⏱️ CIMA sin respuesta:', endpoint);
                throw err;
            }
            if (error.name === 'AbortError') {
                throw error;
            }
            // Un 204 o un cuerpo vacío es una RESPUESTA de CIMA («este registro no lo expongo»),
            // no un fallo: no se pinta como error en consola ni marca la API como caída. Se sigue
            // lanzando para que cada llamador decida, como hasta ahora.
            if (error.code === 'NO_CONTENT') {
                throw error;
            }
            console.error('❌ CIMA API Error:', error.message);
            this.isOnline = false;
            throw error;
        }
    }

    // ============================================
    // BÚSQUEDA DE MEDICAMENTOS
    // ============================================

    /**
     * Lee si lo tecleado en Buscar es un código escrito de otra forma (COLA 44). Pura.
     *
     * El código nacional de la caja lleva 7 cifras: las 6 que usa CIMA y un dígito de control, que
     * es el del EAN-13 de `847000` + esas 6. Se aceptan «C.N. 764529», «764529.0», el código de
     * barras (13 o 14 cifras) y el texto del bidimensional (`01` + 14 cifras + lote y caducidad).
     *
     * `control` dice si ese dígito cuadra; NO decide: hay envases oficiales que no cumplen la regla
     * (5 de 17.850 en un fichero de la AEMPS de octubre de 2026), así que se busca y se avisa.
     * Siete cifras sueltas no se leen aquí: pueden ser un número de registro (ver `cnDeSieteCifras`).
     *
     * @returns {{tipo: 'cn', codigo: string, control: (boolean|null)}|{tipo: 'atc', codigo: string}|null}
     */
    static leerCodigo(query) {
        const q = String(query ?? '').trim();
        const cn = (codigo, digito) => ({ tipo: 'cn', codigo, control: digito === undefined ? null : CimaAPI.digitoControlCN(codigo) === Number(digito) });
        let m = q.match(/^c\.?\s?n\.?\s*:?\s*(\d{6})(?:\s?[.\-]?\s?(\d))?$/i) || q.match(/^(\d{6})\s?[.\-]\s?(\d)$/)
            || q.match(/^0?847000(\d{6})(\d)$/) || q.match(/^(?:01|\(01\))0847000(\d{6})(\d)/);
        if (m) return cn(m[1], m[2]);
        // Grupo ATC completo en alguno de sus niveles (C09, C09A, C09AA, C09AA02).
        m = q.match(/^[a-dghjlmnprsv]\d{2}(?:[a-z](?:[a-z](?:\d{2})?)?)?$/i);
        return m ? { tipo: 'atc', codigo: q.toUpperCase() } : null;
    }

    /** Dígito de control de un código nacional de 6 cifras: el del EAN-13 de `847000` + CN. */
    static digitoControlCN(cn) {
        const suma = [...`847000${cn}`].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
        return (10 - (suma % 10)) % 10;
    }

    /** Las 6 primeras de 7 cifras sueltas si la última es su dígito de control; si no, null. */
    static cnDeSieteCifras(query) {
        const m = String(query ?? '').trim().match(/^(\d{6})(\d)$/);
        return m && CimaAPI.digitoControlCN(m[1]) === Number(m[2]) ? m[1] : null;
    }

    /**
     * Búsqueda de medicamentos con múltiples criterios
     * @param {Object} params - Parámetros de búsqueda
     */
    async searchMedicamentos(params, options = {}) {
        const queryParams = new URLSearchParams();

        Object.entries(params).forEach(([key, value]) => {
            if (value !== undefined && value !== null && value !== '') {
                queryParams.append(key, value);
            }
        });

        return this._request(`/medicamentos?${queryParams.toString()}`, options);
    }

    /**
     * Trae TODOS los resultados de una búsqueda, paginando de verdad.
     *
     * CIMA capa sus respuestas en 200 elementos e IGNORA en silencio cualquier
     * `tamanioPagina` mayor (eco: pides 500, te devuelve 200 y no avisa). Un fetch
     * de una sola página que asuma "con tamanioPagina alto ya me llega todo" pierde
     * resultados sin error visible en cuanto el conjunto real supera 200 — bug real
     * encontrado en searchByATC (63/168 indicaciones de la ontología perdían más de
     * la mitad de sus fármacos) y con el mismo patrón latente en Equivalencias y
     * Alternativas de Suministro. Usar SIEMPRE este helper en vez de un fetch suelto
     * con tamanioPagina>100 cuando se necesite el conjunto completo.
     * @param {Object} params - Mismos params que searchMedicamentos (sin pagina/tamanioPagina)
     * @param {Object} options - { analyticsOptions, maxPages, analyticsResto, paralelo } (maxPages
     *   default 10 = hasta 2000 resultados). `analyticsResto`: opciones de las páginas 2 y
     *   siguientes (por defecto, las mismas que la primera); Buscar las marca secundarias para que
     *   una búsqueda cuente una vez. `paralelo`: pide esas páginas a la vez en vez de una tras otra;
     *   si falla una, falla la consulta entera (nunca se devuelve una lista con un hueco).
     * `totalDeclarado` es el `totalFilas` tal y como lo dio CIMA, o null si alguna página no lo
     * trajo legible o no trajo el MISMO que la primera; quien necesite AFIRMAR que tiene el
     * conjunto entero compara contra él, no contra `totalFilas`, que a falta de dato vale el número
     * de filas recibidas (revisión de Codex, 17/10/2026).
     * @returns {Promise<{resultados: Array, totalFilas: number, totalDeclarado: (number|null)}>}
     */
    async searchMedicamentosAll(params, options = {}) {
        const { analyticsOptions = {}, maxPages = 10, analyticsResto = analyticsOptions, paralelo = false } = options;
        const pageSize = 200; // tope real de CIMA, no un "máximo razonable" nuestro

        const first = await this.searchMedicamentos({ ...params, tamanioPagina: pageSize, pagina: 1 }, analyticsOptions);
        let allResults = [...(first?.resultados || [])];
        let totalDeclarado = Number.isInteger(first?.totalFilas) && first.totalFilas >= 0 ? first.totalFilas : null;
        const totalFilas = first?.totalFilas || allResults.length;
        const actualPageSize = allResults.length || pageSize;

        if (totalFilas > allResults.length) {
            const totalPages = Math.min(Math.ceil(totalFilas / actualPageSize), maxPages);
            const pedir = (pagina) => this.searchMedicamentos({ ...params, tamanioPagina: pageSize, pagina }, analyticsResto);
            const anotar = (page) => {
                if (page?.totalFilas !== totalDeclarado) totalDeclarado = null;
                if (page?.resultados?.length) allResults = allResults.concat(page.resultados);
            };
            if (paralelo) {
                const paginas = [];
                for (let pagina = 2; pagina <= totalPages; pagina += 1) paginas.push(pedir(pagina));
                (await Promise.all(paginas)).forEach(anotar);
            } else {
                for (let pagina = 2; pagina <= totalPages; pagina += 1) anotar(await pedir(pagina));
            }
        }

        return { resultados: allResults, totalFilas, totalDeclarado };
    }

    /**
     * Búsqueda inteligente: detecta si es nombre, CN o principio activo
     * @param {string} query - Término de búsqueda
     * @param {Object} filters - Filtros adicionales
     */
    async smartSearch(query, filters = {}, options = {}) {
        const trimmed = query.trim();
        const params = { ...filters };

        // Por defecto solo comercializados si no se especifica
        if (params.comerc === undefined) {
            params.comerc = 1;
        }

        // Detectar tipo de búsqueda: un número va por identificador (CN o nº de registro)
        const porNumero = await this.searchByNumber(trimmed, params, options);
        if (porNumero) return porNumero;

        if (/^[A-Za-z]\d{2}/.test(trimmed)) {
            // Código ATC (empieza con letra + 2 dígitos)
            params.atc = trimmed;
        } else {
            // Nombre o principio activo
            params.nombre = trimmed;
        }

        return this.searchMedicamentos(params, options);
    }

    /**
     * Búsqueda por identificador numérico: código nacional (CN) o número de registro.
     *
     * Un número puro puede ser cualquiera de los dos y su forma no basta para saberlo. Medido el
     * 03/10/2026 sobre el índice ATC (22.644 registros): el 79 % de los nregistros tiene 5
     * dígitos, pero los hay de 4 a 15, y 62 tienen 6-7, la misma forma que un CN (1191360 es
     * WAYLIVRA). Ninguno de esos 62 era entonces también un CN real.
     *
     * Por eso con 6-7 dígitos se preguntan las DOS cosas y se unen, CN primero: si algún día un
     * número es el CN de un medicamento y el nregistro de otro, salen los dos en vez de esconder
     * uno. Con otra longitud solo puede ser nregistro, y `nregistro=` casa exacto en CIMA.
     * La petición por nregistro va siempre sin analítica: la del CN, o la de texto si no hay
     * acierto, es la que cuenta, como antes.
     *
     * Un fallo de la consulta por registro NO es «no es un registro» (hallazgo 12 de la revisión
     * de Fable, 11/11/2026): antes `.catch(() => null)` lo convertía en eso, se buscaba el número
     * como texto, CIMA daba 0 y la pantalla decía «sin resultados» de un medicamento que existe.
     * Ahora el error sube, igual que el del CN. Un 204 de CIMA sí es «no hay».
     *
     * @returns {Promise<Object|null>} `null` si la consulta no es un número, o si no tiene forma
     *   de CN y no es ningún registro: entonces decide quien llama (normalmente, buscar texto).
     * @throws si la consulta por registro falla y no hay un CN encontrado que la haga innecesaria
     */
    async searchByNumber(query, filters = {}, options = {}) {
        const q = String(query || '').trim();
        if (!/^\d+$/.test(q)) return null;
        const noTrack = { ...options, headers: { ...options.headers, 'X-MC-Autocomplete': '1' } };
        const porRegistro = this.searchMedicamentos({ nregistro: q, ...filters }, noTrack)
            .then(r => ({ r }), error => (error?.code === 'NO_CONTENT' ? { r: null } : { error }));

        if (!/^\d{6,7}$/.test(q)) {
            const { r, error } = await porRegistro;
            if (error) throw error;
            return r?.resultados?.length ? r : null;
        }

        // Si el CN falla, el error sube como antes. El nregistro es un añadido: su fallo solo se
        // calla si el CN encontró algo; si no, decir «sin resultados» escondería un registro.
        const [porCN, { r: reg, error: errorRegistro }] = await Promise.all([
            this.searchMedicamentos({ cn: q, ...filters }, options),
            porRegistro,
        ]);
        if (errorRegistro && !porCN?.resultados?.length) throw errorRegistro;
        const vistos = new Set();
        const resultados = [...(porCN?.resultados || []), ...(reg?.resultados || [])]
            .filter(m => !vistos.has(m.nregistro) && vistos.add(m.nregistro));
        return { ...porCN, resultados, totalFilas: resultados.length };
    }

    /**
     * Búsqueda por tipo explícito (estilo HCE profesional)
     * Implementa búsqueda en cascada para mayor robustez
     * @param {string} query - Término de búsqueda
     * @param {'pa'|'marca'|'cn'} type - Tipo de búsqueda
     * @param {Object} filters - Filtros adicionales
     * @returns {Promise<Object>} Resultados de búsqueda
     */
    async searchByType(query, type = 'pa', filters = {}) {
        const trimmed = query.trim();
        if (!trimmed) {
            return { resultados: [], totalFilas: 0 };
        }

        const baseFilters = {
            comerc: filters.comerc ?? 1,
            ...filters
        };

        // Búsqueda primaria según tipo
        let results;
        switch (type) {
            case 'cn':
                results = await this.searchMedicamentos({ cn: trimmed, ...baseFilters });
                break;
            case 'marca':
                results = await this.searchMedicamentos({ nombre: trimmed, ...baseFilters });
                break;
            case 'pa':
            default:
                // Búsqueda en cascada para PA:
                // 1. Intentar practiv1 (medicamento principal con este PA)
                results = await this.searchMedicamentos({ practiv1: trimmed, ...baseFilters });

                // 2. También buscar en practiv2 (asociaciones); petición secundaria, sin analítica
                const results2 = await this.searchMedicamentos({ practiv2: trimmed, ...baseFilters }, { headers: { 'X-MC-Autocomplete': '1' } });
                if (results2.resultados && results2.resultados.length > 0) {
                    // Merge results, avoiding duplicates by nregistro
                    const existingIds = new Set((results.resultados || []).map(m => m.nregistro));
                    const newAssoc = results2.resultados.filter(m => !existingIds.has(m.nregistro));
                    if (newAssoc.length > 0) {
                        console.log(`🔗 Encontradas ${newAssoc.length} asociaciones adicionales`);
                        results.resultados = [...(results.resultados || []), ...newAssoc];
                        results.totalFilas = (results.totalFilas || 0) + newAssoc.length;
                    }
                }

                // 3. Si aún vacío, fallback a búsqueda por nombre (más flexible)
                // Marcado como secundario para no duplicar la entrada de analítica
                if (!results.resultados || results.resultados.length === 0) {
                    console.log('🔄 Fallback: practiv vacío, intentando nombre...');
                    results = await this.searchMedicamentos({ nombre: trimmed, ...baseFilters }, { headers: { 'X-MC-Autocomplete': '1' } });
                }
                break;
        }

        return results;
    }

    /**
     * Obtener detalles completos de un medicamento por nregistro
     * @param {string} nregistro 
     */
    async getMedicamento(nregistro, options = {}) {
        return this._request(`/medicamento?nregistro=${nregistro}`, options);
    }

    /**
     * Obtener medicamento por Código Nacional
     * @param {string} cn 
     */
    async getMedicamentoByCN(cn, options = {}) {
        return this._request(`/medicamento?cn=${cn}`, options);
    }

    // ============================================
    // NOTAS DE SEGURIDAD Y MATERIALES INFORMATIVOS
    // ============================================

    // `getNotas` vive más abajo (NOTAS DE SEGURIDAD Y ALERTAS). Aquí había otra definición, anterior, que
    // tragaba el error y devolvía [] («sin notas»): JavaScript se queda con la última de la clase,
    // así que era código muerto, pero habría vuelto a mandar si alguien borraba la buena. Se quitó
    // el 11/11/2026 (hallazgo 15 de la revisión de Fable).

    /**
     * Obtener materiales informativos de seguridad
     * Incluye guías para profesionales/pacientes, tarjetas de alerta, vídeos, etc.
     *
     * Un fallo SUBE como error (hallazgo 9 de la revisión de Fable, 11/11/2026): antes devolvía
     * listas vacías y la pantalla lo pintaba como «no tiene materiales», con check verde en
     * favoritos. Solo un 204 o un cuerpo vacío de CIMA es «no hay».
     * @param {string} nregistro - Número de registro del medicamento
     * @returns {Promise<{profesional: Array, paciente: Array}>}
     * @throws si CIMA no responde o responde con error
     */
    async getMateriales(nregistro) {
        let response;
        try {
            response = await this._request(`/materiales/${nregistro}`);
        } catch (error) {
            if (error?.code === 'NO_CONTENT') return { profesional: [], paciente: [] };
            throw error;
        }
        if (!response) return { profesional: [], paciente: [] };
        return {
            profesional: response.listaDocsProfesional || [],
            paciente: response.listaDocsPaciente || []
        };
    }

    /**
     * Obtiene el catálogo completo de medicamentos con materiales informativos
     * Endpoint dedicado que devuelve los ~276 medicamentos con docs de seguridad
     * @returns {Promise<Array>} Array con todos los medicamentos y sus materiales
     */
    async getMaterialesCatalogo() {
        // Antes se hacía UN solo call con pageSize=300 asumiendo que basta. Es el mismo patrón
        // que ocultó media verdad en searchByATC: hoy /materiales devuelve 281 de 300, así que
        // el día que el catálogo pase de 300 se truncaría en silencio, sin error. Se pagina
        // contra totalFilas y se avisa si aun así falta algo.
        //
        // Un fallo SUBE como error (hallazgo 9 de la revisión de Fable, 11/11/2026): antes se
        // devolvía [] y la vista Materiales se quedaba en «0 medicamentos» hasta recargar. Un
        // catálogo sin `resultados` tampoco es «vacío»: hoy tiene ~280 entradas.
        const PAGE_SIZE = 300;
        const MAX_PAGES = 10;
        const first = await this._request(`/materiales?pagina=1&pageSize=${PAGE_SIZE}`);
        if (!first || !Array.isArray(first.resultados)) {
            throw new Error('CIMA devolvió el catálogo de materiales sin resultados');
        }
        const all = [...first.resultados];
        const totalFilas = first.totalFilas || all.length;
        const actualPageSize = all.length || PAGE_SIZE;
        const totalPages = Math.min(Math.ceil(totalFilas / actualPageSize), MAX_PAGES);
        for (let pagina = 2; pagina <= totalPages; pagina += 1) {
            const page = await this._request(`/materiales?pagina=${pagina}&pageSize=${PAGE_SIZE}`);
            if (!page || !page.resultados || !page.resultados.length) break;
            all.push(...page.resultados);
        }
        if (all.length < totalFilas) {
            console.warn(`Catálogo de materiales incompleto: ${all.length} de ${totalFilas}`);
        }
        return all;
    }

    // ============================================
    // FICHAS TÉCNICAS Y DOCUMENTOS
    // ============================================

    /**
     * Búsqueda avanzada en fichas técnicas
     * @param {Array} criterios - Array de {seccion, texto, contiene}
     */
    async searchInFichaTecnica(criterios) {
        // Esta función requiere POST, necesita proxy para funcionar desde browser
        return this._request('/buscarEnFichaTecnica', {
            method: 'POST',
            body: JSON.stringify(criterios)
        }, false);
    }

    /**
     * Cache para códigos ATC (cargados una vez)
     */
    _atcCache = null;
    _atcCacheLoading = false;

    /**
     * Obtiene códigos ATC desde la API de maestras (con caché)
     * @param {string} parentCode - Código padre para filtrar subcategorías (ej: "J01")
     * @returns {Promise<Array>} Lista de códigos ATC
     */
    async getATCCodes(parentCode = '') {
        try {
            // Cargar todos los ATCs una vez y cachear
            if (!this._atcCache && !this._atcCacheLoading) {
                this._atcCacheLoading = true;
                console.log('📦 Cargando catálogo ATC completo de CIMA...');

                // Try localStorage first (cache for 24h)
                const cached = localStorage.getItem('medcheck_atc_cache');
                const cacheTime = localStorage.getItem('medcheck_atc_cache_time');
                const cacheAge = cacheTime ? Date.now() - parseInt(cacheTime) : Infinity;
                const cacheValid = cacheAge < 24 * 60 * 60 * 1000; // 24 hours

                if (cached && cacheValid) {
                    try {
                        this._atcCache = JSON.parse(cached);
                        console.log(`✅ Cargados ${this._atcCache.length} códigos ATC desde cache local`);
                        this._atcCacheLoading = false;
                    } catch (e) {
                        console.warn('⚠️ Cache local corrupto, recargando desde API...');
                        localStorage.removeItem('medcheck_atc_cache');
                    }
                }

                // If no valid local cache, fetch from API
                if (!this._atcCache) {
                    try {
                        const data = await this._request('/maestras?maestra=7');

                        if (data && data.resultados && data.resultados.length > 0) {
                            this._atcCache = data.resultados.map(item => ({
                                codigo: item.codigo,
                                nombre: item.nombre
                            }));
                            console.log(`✅ Cargados ${this._atcCache.length} códigos ATC desde API`);

                            // Save to localStorage for next time
                            try {
                                localStorage.setItem('medcheck_atc_cache', JSON.stringify(this._atcCache));
                                localStorage.setItem('medcheck_atc_cache_time', Date.now().toString());
                            } catch (e) {
                                console.warn('⚠️ No se pudo guardar cache en localStorage');
                            }
                        } else {
                            console.warn('⚠️ API devolvió datos vacíos');
                            this._atcCache = [];
                        }
                    } catch (apiError) {
                        console.error('❌ Error cargando ATC desde API:', apiError.message);
                        // Try stale cache as last resort
                        if (cached) {
                            try {
                                this._atcCache = JSON.parse(cached);
                                console.log(`⚠️ Usando cache ATC antiguo (${this._atcCache.length} códigos)`);
                            } catch (e) {
                                this._atcCache = [];
                            }
                        } else {
                            this._atcCache = [];
                        }
                    }
                }
                this._atcCacheLoading = false;
            }


            // Esperar si está cargando
            while (this._atcCacheLoading) {
                await new Promise(r => setTimeout(r, 100));
            }

            // Fallback: if cache is empty, use static minimal data
            if (!this._atcCache || this._atcCache.length === 0) {
                console.log('⚠️ Usando catálogo ATC estático de emergencia');
                this._atcCache = CimaAPI.STATIC_ATC_FALLBACK;
            }


            // Si no hay código padre, devolver categorías principales (nivel 1)
            if (!parentCode) {
                const mainCodes = [];
                const seen = new Set();
                for (const item of this._atcCache) {
                    const firstLetter = item.codigo?.charAt(0);
                    if (firstLetter && !seen.has(firstLetter)) {
                        seen.add(firstLetter);
                        mainCodes.push({
                            codigo: firstLetter,
                            nombre: this.getATCCategoryName(firstLetter)
                        });
                    }
                }
                return mainCodes.sort((a, b) => a.codigo.localeCompare(b.codigo));
            }

            // Determinar nivel siguiente
            const parentLength = parentCode.length;
            const nextLevel = this.getNextATCLevel(parentLength);

            console.log(`🔍 Buscando subcódigos de ${parentCode} (nivel ${nextLevel})`);

            // Filtrar códigos que empiezan con el padre
            const subcodes = [];
            const seen = new Set();
            const upperParent = parentCode.toUpperCase();

            for (const item of this._atcCache) {
                const code = item.codigo?.toUpperCase();
                if (!code || !code.startsWith(upperParent)) continue;
                if (code === upperParent) continue; // Skip exact match

                // Extraer subcódigo del nivel siguiente
                const subcode = code.substring(0, nextLevel);
                if (subcode.length >= nextLevel && !seen.has(subcode)) {
                    seen.add(subcode);
                    // Buscar el nombre correspondiente en el cache
                    const fullItem = this._atcCache.find(i => i.codigo?.toUpperCase() === subcode);
                    subcodes.push({
                        codigo: subcode,
                        nombre: fullItem?.nombre || subcode
                    });
                }
            }

            console.log(`✅ Encontrados ${subcodes.length} subcódigos para ${parentCode}`);
            return subcodes.sort((a, b) => a.codigo.localeCompare(b.codigo));
        } catch (error) {
            console.error('❌ Error fetching ATC codes:', error);
            this._atcCacheLoading = false;
            return [];
        }
    }

    /**
     * Determina la longitud del siguiente nivel ATC
     * Estructura ATC: A (1) -> A01 (3) -> A01A (4) -> A01AA (5) -> A01AA01 (7)
     */
    getNextATCLevel(currentLength) {
        if (currentLength === 1) return 3;  // A -> A01
        if (currentLength === 3) return 4;  // A01 -> A01A
        if (currentLength === 4) return 5;  // A01A -> A01AA
        if (currentLength === 5) return 7;  // A01AA -> A01AA01
        return currentLength + 1;
    }

    /**
     * Busca categorías ATC por nombre en el cache de maestras
     * Esto permite encontrar términos como "ansiolíticos" → N05B
     * @param {string} query - Término de búsqueda (ej: "ansiolíticos", "diuréticos")
     * @param {Object} options - Opciones de búsqueda
     * @param {number} options.maxResults - Máximo de resultados (default: 5)
     * @param {number} options.minCodeLength - Longitud mínima de código ATC a devolver (default: 3)
     * @param {number} options.maxCodeLength - Longitud máxima de código ATC (default: 5, evita principios activos)
     * @returns {Promise<Array>} Lista de matches { codigo, nombre, score }
     */
    async searchATCByName(query, options = {}) {
        const { maxResults = 5, minCodeLength = 3, maxCodeLength = 5 } = options;

        // Asegurar que el cache está cargado
        if (!this._atcCache) {
            await this.getATCCodes();
        }

        if (!this._atcCache || this._atcCache.length === 0) {
            return [];
        }

        const normalizedQuery = query.toLowerCase()
            .normalize('NFD').replace(/[̀-ͯ]/g, ''); // Quitar acentos

        const matches = [];

        for (const item of this._atcCache) {
            const code = item.codigo;
            const codeLen = code?.length || 0;

            // Filtrar por longitud de código (queremos grupos terapéuticos, no principios activos)
            if (codeLen < minCodeLength || codeLen > maxCodeLength) continue;

            const nombre = (item.nombre || '').toLowerCase()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

            // Match exacto
            if (nombre === normalizedQuery) {
                matches.push({ codigo: code, nombre: item.nombre, score: 100 });
                continue;
            }

            // El nombre contiene la query completa
            if (nombre.includes(normalizedQuery)) {
                // Priorizar matches más cortos (más específicos)
                const score = 80 - (nombre.length - normalizedQuery.length) / 10;
                matches.push({ codigo: code, nombre: item.nombre, score: Math.max(score, 60) });
                continue;
            }

            // La query contiene el nombre ATC (ej: "anti" en "anticoagulantes")
            if (normalizedQuery.length >= 4 && nombre.includes(normalizedQuery)) {
                matches.push({ codigo: code, nombre: item.nombre, score: 50 });
            }
        }

        // Ordenar por score y limitar resultados
        matches.sort((a, b) => b.score - a.score);
        return matches.slice(0, maxResults);
    }

    /**
     * Extrae subcódigos ATC únicos del siguiente nivel a partir de los resultados de búsqueda
     * Esto permite derivar subcategorías dinámicamente sin mantener datos manuales
     * @param {Array} medications - Lista de medicamentos con sus ATCs
     * @param {string} parentCode - Código ATC padre
     * @returns {Array} Lista de subcódigos únicos con conteo
     */
    extractATCSubcodes(medications, parentCode) {
        const nextLevel = this.getNextATCLevel(parentCode.length);
        const subcodes = new Map(); // codigo -> { count, nombres }
        const upperParent = parentCode.toUpperCase();

        for (const med of medications) {
            if (!med.atcs || !Array.isArray(med.atcs)) continue;

            for (const atc of med.atcs) {
                const code = atc.codigo?.toUpperCase();
                if (!code || !code.startsWith(upperParent)) continue;
                if (code === upperParent) continue; // Skip exact match

                const subcode = code.substring(0, nextLevel);
                if (subcode.length >= nextLevel) {
                    if (!subcodes.has(subcode)) {
                        subcodes.set(subcode, { count: 0, nombre: atc.nombre || subcode });
                    }
                    subcodes.get(subcode).count++;
                }
            }
        }

        return Array.from(subcodes.entries())
            .map(([codigo, data]) => ({
                codigo,
                nombre: data.nombre,
                count: data.count
            }))
            .sort((a, b) => a.codigo.localeCompare(b.codigo));
    }

    /**
     * Nombres de categorías ATC principales
     */
    getATCCategoryName(code) {
        const names = {
            'A': 'Ap. Digestivo y Metabolismo',
            'B': 'Sangre y Órganos Hematopoyéticos',
            'C': 'Sistema Cardiovascular',
            'D': 'Dermatológicos',
            'G': 'Sistema Genitourinario y Hormonas Sexuales',
            'H': 'Preparados Hormonales Sistémicos',
            'J': 'Antiinfecciosos Sistémicos',
            'L': 'Antineoplásicos e Inmunomoduladores',
            'M': 'Sistema Musculoesquelético',
            'N': 'Sistema Nervioso',
            'P': 'Antiparasitarios e Insecticidas',
            'R': 'Sistema Respiratorio',
            'S': 'Órganos de los Sentidos',
            'V': 'Varios'
        };
        return names[code] || code;
    }

    /**
     * Índice `nregistro → ATC` precompilado, para no pedir el detalle de cada medicamento.
     *
     * POR QUÉ EXISTE: CIMA no devuelve el ATC en su listado, así que verificar el prefijo costaba
     * UNA PETICIÓN POR MEDICAMENTO — 2.427 medidas para «hipertensión». El índice lo resuelve con
     * una descarga de ~107 KB comprimidos que además se reutiliza en toda la sesión.
     *
     * SE VALIDA ANTES DE USARSE, y por eso esto no es un simple fetch. El contrato declara un
     * desfase máximo de 3 días medido contra la fecha que publica la AEMPS
     * (`listprescriptiondate`), NO contra la fecha en que nosotros lo generamos: vigilar el reloj
     * propio deja el índice en verde para siempre aunque la fuente deje de publicar. Si el índice
     * falta, no parsea o viene caducado, esto devuelve null y la búsqueda sigue por el camino de
     * siempre. Degrada hacia lo lento, nunca hacia lo incorrecto.
     *
     * Contrato: docs/medcheck/private/2026-09-14_contrato-indices-precompilados.md
     */
    /**
     * Longitud del código ATC -> nivel de la clasificación. Es la inversa de `getNextATCLevel`,
     * y la estructura es POSICIONAL por definición de la OMS: 1 letra (anatómico), 2 dígitos
     * (terapéutico), 1 letra (farmacológico), 1 letra (químico), 2 dígitos (principio activo).
     */
    static get ATC_NIVEL_POR_LONGITUD() {
        return { 1: 1, 3: 2, 4: 3, 5: 4, 7: 5 };
    }

    /**
     * Reconstruye la jerarquía ATC tal y como la devuelve CIMA, a partir del código suelto que
     * guarda el índice precompilado.
     *
     * POR QUÉ EXISTE, que es un defecto medido y no una precaución. El índice almacena un solo
     * código —`A10BJ06`— mientras que el detalle de CIMA devuelve los tres niveles con su nombre
     * y su `nivel`:
     *
     *     [{codigo:'A10B', nivel:3}, {codigo:'A10BJ', nivel:4}, {codigo:'A10BJ06', nivel:5}]
     *
     * Al resolver por índice se escribía `[{codigo:'A10BJ06'}]` a secas, y eso rompía a todo el que
     * lee `med.atcs` esperando la forma de CIMA. Medido el 2026-09-14 sobre los 263 prefijos de la
     * ontología clínica (17.996 medicamentos, 83,8 % resueltos por índice):
     *
     *   - la agrupación por ATC caía al nivel 5, que es el principio activo — «agrupar por él es
     *     no agrupar», dice el propio comentario de `_groupResults`— y perdía el título: 1.475
     *     claves distintas, TODAS «Sin nombre». Lo vio Ernesto en producción con los arGLP-1;
     *   - `med.atcs[0]` cambiaba de significado según el camino: el nivel 3 por CIMA, el nivel 5
     *     por índice. Lo leen la tarjeta, el badge EML y la ficha;
     *   - `med.atcs.find(a => a.nivel === 5)` devolvía vacío, porque no había `nivel`: es el código
     *     con el que se busca la utilización observada (DHD);
     *   - las comparaciones exactas contra un código de nivel 4 no casaban nunca.
     *
     * La derivación es determinista y está VERIFICADA contra CIMA, no supuesta: en 54 medicamentos
     * muestreados al azar, 53 devuelven exactamente `[3, 4, 5]` y el restante `[3, 4]` porque su
     * código es de nivel 4 (`R05X_`). El nivel 5 de CIMA coincide con el código del índice en los
     * 53 que lo tienen.
     *
     * El `nombre` NO se inventa: se deja `null` y lo rellena quien pueda (`hydrateAtcNames`).
     * Derivar el código es aritmética sobre una estructura posicional; derivar el nombre sería
     * escribir nosotros una nomenclatura oficial que no es nuestra.
     */
    static atcJerarquia(codigo) {
        const code = String(codigo ?? '').trim().toUpperCase();
        const nivel = CimaAPI.ATC_NIVEL_POR_LONGITUD[code.length];
        // Un código que no encaja en ninguna longitud de la clasificación no se descompone: se
        // devuelve tal cual y sin `nivel`, que es la forma de decir "esto no lo entiendo" sin
        // perderlo. El Nomenclátor trae `XXXXXX` en 5 registros (medido 2026-09-14) y eso no es
        // un ATC: inventarle una jerarquía sería fabricar un grupo terapéutico inexistente.
        if (!nivel || !/^[A-Z][0-9A-Z_]*$/.test(code)) return code ? [{ codigo: code, nombre: null }] : [];
        // De nivel 3 hacia abajo, que es lo que CIMA devuelve. Un código más corto que el nivel 3
        // se emite solo a sí mismo en vez de inventarle ancestros que CIMA tampoco da.
        const longitudes = [4, 5, 7].filter(l => l <= code.length);
        const cadena = (longitudes.length ? longitudes : [code.length])
            .map(l => ({ codigo: code.slice(0, l), nombre: null, nivel: CimaAPI.ATC_NIVEL_POR_LONGITUD[l] }));
        return cadena;
    }

    /**
     * Pone NOMBRE a los códigos ATC que el índice solo sabe numerar, preguntándoselo a CIMA, que
     * es su autoridad. Rellena hasta el nivel 4 —el subgrupo terapéutico, que es el que agrupa y
     * titula— y deja el nivel 5 sin nombre a propósito: es el principio activo, la ficha del
     * medicamento recarga su detalle completo de CIMA al abrirse, y nombrarlos todos costaría
     * justo la petición por medicamento que el índice existe para evitar.
     *
     * EL COSTE, medido sobre el índice el 2026-09-14 y no estimado: una búsqueda pide UNA petición
     * por subgrupo distinto, no por medicamento. «Hipertensión» —el peor caso realista, 2.700
     * medicamentos— tiene 38 subgrupos; «diabetes» 13; los arGLP-1, 1. Son 38 peticiones frente a
     * las 2.428 de antes del índice, y a la segunda búsqueda son 0 porque la caché ya los tiene.
     * Todo el índice reúne 667 subgrupos, así que con el uso normal la caché acaba completa.
     *
     * Una petición devuelve la jerarquía entera, así que nombrar un subgrupo nombra de paso a su
     * grupo anatómico-terapéutico. Si CIMA no responde, el nombre se queda en `null` y se ve el
     * código: degradar a un título más pobre, nunca a uno inventado.
     */
    async hydrateAtcNames(meds, { max = 60, batch = 10, peticion = {} } = {}) {
        if (!Array.isArray(meds) || !meds.length) return;
        const cache = this._atcNameCacheRead();

        // Qué falta por nombrar, y con qué medicamento se puede preguntar.
        const representante = new Map(); // codigo (nivel<=4) -> nregistro que lo lleva
        for (const med of meds) {
            for (const a of (Array.isArray(med?.atcs) ? med.atcs : [])) {
                if (!a?.codigo || a.nombre || !(a.nivel <= 4)) continue;
                if (cache[a.codigo]) { a.nombre = cache[a.codigo]; continue; }
                if (!representante.has(a.codigo) && med.nregistro) representante.set(a.codigo, med.nregistro);
            }
        }
        if (representante.size) {
            // UNA petición por medicamento representante, no por código: el detalle devuelve la
            // jerarquía entera, así que el mismo medicamento que nombra el subgrupo nombra también
            // su grupo. Sin esta deduplicación, `D07AA` y `D07A` pedirían dos veces el mismo
            // `nregistro` por ir en el mismo lote.
            const porNregistro = [...new Set(representante.values())].slice(0, max);
            for (let i = 0; i < porNregistro.length; i += batch) {
                const lote = porNregistro.slice(i, i + batch);
                await Promise.all(lote.map(async (nregistro) => {
                    try {
                        // `peticion`: limitador y plazo de la búsqueda que lo pide (R5).
                        const full = await this.getMedicamento(nregistro, { ...peticion, headers: { 'X-MC-Autocomplete': '1' } });
                        for (const a of (Array.isArray(full?.atcs) ? full.atcs : [])) {
                            if (a?.codigo && a?.nombre) cache[a.codigo] = a.nombre;
                        }
                    } catch (e) {
                        // Sin nombre se ve el código: no es motivo para romper la búsqueda. Una
                        // cancelación deliberada SÍ (P2 de la revisión del delta): tragarla devolvía
                        // un resultado y daba el grupo por completo tras cancelarse.
                        if (e?.name === 'AbortError') throw e;
                    }
                }));
            }
            this._atcNameCacheWrite(cache);
        }

        // Aplicar a TODOS, incluidos los que ya venían de CIMA con su nombre puesto.
        for (const med of meds) {
            for (const a of (Array.isArray(med?.atcs) ? med.atcs : [])) {
                if (a && !a.nombre && cache[a.codigo]) a.nombre = cache[a.codigo];
            }
        }
    }

    /** Caché de nombres ATC. Se guardan aparte de los medicamentos porque son una nomenclatura,
     *  no un dato del medicamento: la OMS la revisa una vez al año. */
    _atcNameCacheRead() {
        try {
            const raw = JSON.parse(localStorage.getItem('mc_atc_names') || '{}');
            const TTL = 90 * 24 * 60 * 60 * 1000;
            if (!raw || typeof raw !== 'object' || !raw.t || (Date.now() - raw.t) > TTL) return {};
            return (raw.n && typeof raw.n === 'object') ? raw.n : {};
        } catch (e) { return {}; }
    }

    _atcNameCacheWrite(nombres) {
        try { localStorage.setItem('mc_atc_names', JSON.stringify({ t: Date.now(), n: nombres })); }
        catch (e) { /* cuota llena o almacenamiento bloqueado: se vuelve a preguntar, nada se rompe */ }
    }

    async loadAtcIndex(url = 'assets/data/atc-index.json') {
        if (this._atcIndexPromise) return this._atcIndexPromise;
        const MAX_DESFASE_DIAS = 3;
        this._atcIndexPromise = fetch(url)
            .then(r => (r.ok ? r.json() : null))
            .then((data) => {
                const atc = (data && typeof data.atc === 'object' && data.atc) || null;
                const fechaFuente = data?._meta?.listprescriptiondate;
                if (!atc || !fechaFuente) throw new Error('índice ausente o sin fecha de fuente');
                const dias = (Date.now() - Date.parse(`${fechaFuente}T00:00:00Z`)) / 86400000;
                if (!Number.isFinite(dias)) throw new Error(`fecha de fuente ilegible: ${fechaFuente}`);
                if (dias > MAX_DESFASE_DIAS) {
                    throw new Error(`la fuente tiene ${dias.toFixed(1)} días (máximo ${MAX_DESFASE_DIAS})`);
                }
                this._atcIndexMeta = data._meta;
                this._atcIndex = atc;
                return atc;
            })
            .catch((err) => {
                console.warn('[atc] índice no utilizable, se verifica en vivo:', err.message);
                this._atcIndex = null;
                return null;
            });
        return this._atcIndexPromise;
    }

    /**
     * Búsqueda por código ATC - Con filtrado estricto y verificación de ATC
     * @param {string} atcCode - Código ATC (ej: "C09", "J01", "A07")
     * @param {Object} options - Opciones adicionales
     * @returns {Promise<Object>} Resultados de medicamentos
     */
    async searchByATC(atcCode, options = {}) {
        const upperCode = atcCode.toUpperCase();
        // Limitador y plazo de la búsqueda que nos llama (R5): llegan a TODAS las peticiones de
        // este grupo, también a las de verificación del ATC, que antes iban por su cuenta.
        const red = {};
        if (options.limitador) red.limitador = options.limitador;
        if (options.signal) red.signal = options.signal;
        const analyticsOptions = options.noTrack
            ? { ...red, headers: { 'X-MC-Autocomplete': '1' } }
            : { ...red };

        console.log(`🔍 Buscando ATC ${upperCode}...`);

        const { resultados, totalFilas, totalDeclarado } = await this.searchMedicamentosAll({
            atc: upperCode,
            comerc: options.comercializados !== false ? 1 : undefined
        }, { analyticsOptions, maxPages: CimaAPI.ATC_MAX_PAGINAS });

        console.log(`📥 Recuperados ${resultados.length} de ${totalFilas} resultados`);

        // Lo recibido se coteja con lo que CIMA DECLARÓ, antes del filtro de prefijo (hallazgo 6 de
        // la revisión de Fable, 11/11/2026). Una página que llega `200 OK` con `resultados: []`, una
        // que cambia el `totalFilas` a mitad o el tope de páginas dejaban un grupo cortado que se
        // pintaba como entero. Ahora es un error con código, y `_consultarGruposATC` lo manda a
        // `fallidos` con motivo «incompleto»: lista marcada como parcial y «Reintentar ese grupo».
        if (!Number.isInteger(totalDeclarado) || resultados.length < totalDeclarado) {
            const err = new Error(totalDeclarado === null
                ? `CIMA no dio un recuento fiable del grupo ATC ${upperCode} (llegaron ${resultados.length}): la lista puede estar incompleta`
                : `CIMA entregó ${resultados.length} de ${totalDeclarado} medicamentos del grupo ATC ${upperCode}: la lista está incompleta`);
            err.code = 'LISTA_INCOMPLETA';
            err.recibidos = resultados.length;
            err.declarados = totalDeclarado;
            throw err;
        }

        let allResults = resultados;
        if (allResults.length === 0) {
            return { resultados: [], totalFilas: 0, sinVerificar: [] };
        }
        /** nregistro de los que no se pudo comprobar el ATC porque CIMA no respondió. */
        const sinVerificar = [];

        // FILTRO ESTRICTO: solo medicamentos cuyo ATC COMIENCE con el código buscado
        // La API CIMA hace match de substring, no de prefijo, causando falsos positivos
        // Ej: buscar "C10" devuelve S01BC10 (nepafenaco) porque contiene "C10"
        if (allResults.length > 0 && upperCode.length >= 2) {
            const filtered = [];
            const needsVerification = [];
            let rejected = 0;

            for (const med of allResults) {
                if (med.atcs && Array.isArray(med.atcs) && med.atcs.length > 0) {
                    // Tiene datos ATC: verificar que ALGUNO comience con el código buscado
                    const matches = med.atcs.some(atc =>
                        atc.codigo && atc.codigo.toUpperCase().startsWith(upperCode)
                    );
                    if (matches) {
                        filtered.push(med);
                    } else {
                        rejected++;
                    }
                } else {
                    // Sin datos ATC en la respuesta: necesita verificación
                    needsVerification.push(med);
                }
            }

            // El índice resuelve en local lo que antes costaba una petición por medicamento. Lo
            // que NO resuelve se queda en la cola de siempre: un `nregistro` que no está en el
            // índice no es un medicamento sin ATC, es uno que hay que ir a verificar.
            if (needsVerification.length > 0) {
                // La carga del índice es COMPARTIDA (una promesa para todas las búsquedas) y no
                // lleva señal; esta búsqueda deja de esperarla cuando vence su plazo o la cancelan,
                // sin cortar la carga para las demás (P2 de la revisión del delta, 22/11/2026).
                const indice = await CimaAPI._esperarConSenal(this.loadAtcIndex(), red.signal);
                if (indice) {
                    const pendientes = [];
                    let resueltos = 0;
                    for (const med of needsVerification) {
                        const entrada = indice[med.nregistro];
                        if (entrada === undefined) { pendientes.push(med); continue; }
                        resueltos++;
                        const codigos = Array.isArray(entrada) ? entrada : [entrada];
                        if (codigos.some(c => c.toUpperCase().startsWith(upperCode))) {
                            // La MISMA forma que devuelve CIMA, no un código suelto: si los dos
                            // caminos no producen la misma estructura, todo lo que lee `med.atcs`
                            // se comporta distinto según por dónde entró el medicamento. Ver
                            // `atcJerarquia` para los cuatro defectos que eso causó.
                            const vistos = new Set();
                            med.atcs = codigos
                                .flatMap(c => CimaAPI.atcJerarquia(c))
                                .filter(a => !vistos.has(a.codigo) && vistos.add(a.codigo));
                            filtered.push(med);
                        } else {
                            rejected++;
                        }
                    }
                    console.log(`⚡ ${resueltos} resueltos por el índice ATC · ${pendientes.length} a verificar en vivo`);
                    needsVerification.length = 0;
                    needsVerification.push(...pendientes);
                }
            }

            // Verificar TODOS los medicamentos sin datos ATC (en lotes paralelos).
            //
            // Una verificación que FALLA no es un descarte (hallazgo 5 de la revisión de Fable,
            // 11/11/2026). Antes el `catch` devolvía `valid: false` y el medicamento se contaba
            // como falso positivo: el grupo constaba como completo y ni el aviso de lista
            // incompleta ni el traspaso a IA se enteraban. Pesa sobre todo con el índice ATC
            // caducado, cuando TODO va por aquí. El medicamento sigue sin pintarse —podría ser un
            // falso positivo de verdad (CIMA hace match por subcadena)—, pero se DECLARA en
            // `sinVerificar` y `_consultarGruposATC` manda el grupo a `fallidos`.
            // Un 204 (CIMA responde que no lo expone) o una ficha sin ATC SÍ son respuestas: se
            // descartan como antes.
            if (needsVerification.length > 0) {
                console.log(`🔎 Verificando ${needsVerification.length} medicamentos sin ATC en respuesta...`);

                // Procesar en lotes de 20 para no saturar
                const batchSize = 20;
                for (let i = 0; i < needsVerification.length; i += batchSize) {
                    const batch = needsVerification.slice(i, i + batchSize);
                    const batchPromises = batch.map(async (med) => {
                        try {
                            const fullMed = await this.getMedicamento(med.nregistro, { ...red, headers: { 'X-MC-Autocomplete': '1' } });
                            if (fullMed && fullMed.atcs && Array.isArray(fullMed.atcs) && fullMed.atcs.length > 0) {
                                const matches = fullMed.atcs.some(atc =>
                                    atc.codigo && atc.codigo.toUpperCase().startsWith(upperCode)
                                );
                                if (matches) {
                                    med.atcs = fullMed.atcs;
                                    return { med, valid: true };
                                }
                            }
                            return { med, valid: false };
                        } catch (e) {
                            if (e?.code === 'NO_CONTENT') return { med, valid: false };
                            // Una cancelación de quien llama no es un medicamento sin verificar.
                            if (e?.name === 'AbortError') throw e;
                            return { med, valid: false, fallo: true };
                        }
                    });

                    const results = await Promise.all(batchPromises);
                    for (const r of results) {
                        if (r.valid) {
                            filtered.push(r.med);
                        } else if (r.fallo) {
                            sinVerificar.push(String(r.med.nregistro));
                        } else {
                            rejected++;
                        }
                    }
                }
            }

            if (rejected > 0) {
                console.log(`🚫 Filtrados ${rejected} falsos positivos (ATC no coincide con prefijo ${upperCode})`);
            }
            if (sinVerificar.length > 0) {
                console.warn(`⚠️ ATC ${upperCode}: ${sinVerificar.length} medicamentos sin verificar (CIMA no respondió)`);
            }

            allResults = filtered;

            // Los resueltos por índice traen la jerarquía pero no la nomenclatura. Sin esto la
            // agrupación por ATC titula con el código desnudo, que es lo que Ernesto encontró en
            // producción el 2026-09-14: 1.475 grupos «Sin nombre».
            await this.hydrateAtcNames(allResults, { peticion: red });
        }

        // Deduplicar por nregistro
        const seen = new Set();
        const unique = allResults.filter(med => {
            if (seen.has(med.nregistro)) return false;
            seen.add(med.nregistro);
            return true;
        });

        console.log(`✅ ATC ${upperCode}: ${unique.length} medicamentos únicos`);

        return {
            resultados: unique,
            totalFilas: unique.length,
            // Un nregistro repetido en la respuesta que sí se verificó por la otra copia ya está.
            sinVerificar: [...new Set(sinVerificar)].filter(n => !seen.has(n)),
        };
    }


    /**
     * Busca indicación usando enfoque HÍBRIDO:
     * 1. Primero busca en diccionario clínico reducido (síndromes multi-ATC)
     * 2. Si no hay match, busca en nombres ATC del cache de maestras
     * 3. Fallback: búsqueda directa si parece código ATC
     * @param {string} query - Término de búsqueda (ej: "hipertensión", "ansiolíticos")
     * @returns {Promise<Object>} Resultados con medicamentos y metadata
     */
    async searchByIndication(query, options = {}) {
        // Garantizar la ontología cargada antes de una búsqueda real (la precarga suele bastar).
        await this._loadClinicalOntology();
        // Sin diccionario no se sigue: los nombres ATC darían «no reconocido» o, peor, otra lista
        // («hipertensión» no es solo C02). Un código ATC no lo necesita.
        if (this._clinicalOntologyFallo && !/^[A-Z]\d{2}/i.test(query.trim())) {
            const err = new Error('No se pudo cargar el diccionario de indicaciones');
            err.code = 'DICCIONARIO_SIN_CARGAR';
            throw err;
        }
        // Normalize: lowercase + remove accents for consistent matching
        const normalizedQuery = query.toLowerCase().trim()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

        // 1. Buscar en diccionario clínico (síndromes, abreviaturas, sinónimos españoles)
        const clinicalMatches = this.findClinicalDictionaryMatches(normalizedQuery);

        // El segundo conjunto (suggest) solo se usa si hay que PREGUNTAR: ofrece las mismas
        // lecturas que ve el usuario en el autocomplete, incluidas las entradas exact por prefijo
        // y los sinónimos de otras entradas ("insuficiencia" → también pancreática y ERC).
        const resolution = this.resolveIndicationCandidates(
            clinicalMatches,
            this.findClinicalDictionaryMatches(normalizedQuery, { suggest: true })
        );
        if (resolution.mode === 'ambiguous') {
            console.log(`📚 Término ambiguo: "${normalizedQuery}" → ${resolution.candidates.map((c) => c.term).join(' | ')}`);
            return {
                resultados: [],
                totalFilas: 0,
                ambiguous: true,
                candidates: resolution.candidates.map((c) => ({ term: c.term, label: c.label || c.term })),
            };
        }
        if (resolution.mode === 'execute') {
            console.log(`📚 Match en diccionario clínico: "${resolution.match.term}"`);
            return this._executeIndicationSearch(resolution.match, options);
        }

        // 2. Buscar en nombres ATC del cache de maestras
        const atcNameMatches = await this.searchATCByName(normalizedQuery);

        if (atcNameMatches.length > 0) {
            const bestMatch = atcNameMatches[0];
            console.log(`🔍 Match en nombres ATC: "${bestMatch.nombre}" (${bestMatch.codigo})`);

            const matchData = {
                atc: bestMatch.codigo,
                label: bestMatch.nombre,
                term: normalizedQuery,
                source: 'atc-cache'
            };
            return this._executeIndicationSearch(matchData, options);
        }

        // 3. Fallback: si parece código ATC, búsqueda directa
        // Por el mismo camino que las demás, para que lleve `consulta` (hallazgo 5 de Fable).
        if (/^[A-Z]\d{2}/i.test(query)) {
            return this._executeIndicationSearch({ label: query, atc: query.toUpperCase(), term: normalizedQuery }, options);
        }

        return { resultados: [], totalFilas: 0, noMatch: true };
    }

    /**
     * Ejecuta la búsqueda ATC basada en un match de indicación
     * @private
     */
    async _executeIndicationSearch(matchData, options) {
        const atcCodes = Array.isArray(matchData.atc) ? matchData.atc : [matchData.atc];
        // Un solo presupuesto para los grupos ATC y la criba 4.1 (R5): mismo limitador de
        // peticiones simultáneas y mismo plazo total. Ver `_presupuestoPeticiones`.
        const presupuesto = this._presupuestoPeticiones(options);
        const peticion = { limitador: presupuesto.limitador, signal: presupuesto.signal };
        try {
            const { resultados: uniqueResults, consulta } = await this._consultarGruposATC(atcCodes, { ...options, ...peticion });

            const sectionFilter = matchData.section41Filter || matchData.sectionFilter;
            if (sectionFilter) {
                const filtered = await this._filterIndicationResultsBySection(uniqueResults, sectionFilter, peticion);
                return {
                    resultados: filtered.resultados,
                    totalFilas: filtered.resultados.length,
                    matchedIndication: {
                        ...matchData,
                        filterSummary: filtered.summary
                    },
                    consulta,
                };
            }

            return {
                resultados: uniqueResults,
                totalFilas: uniqueResults.length,
                matchedIndication: matchData,
                consulta,
            };
        } finally {
            presupuesto.liberar();
        }
    }

    // Presupuesto común de una búsqueda por indicación (R5, 22/11/2026). Ver `_presupuestoPeticiones`.
    static INDICACION_MAX_PETICIONES = 12;
    static INDICACION_PRESUPUESTO_MS = 90000;

    /**
     * PRESUPUESTO COMÚN de las peticiones de una búsqueda por indicación (R5 de la revisión de
     * Codex, 22/11/2026).
     *
     * Una búsqueda pide a CIMA en tres niveles: los grupos ATC (4 a la vez), dentro de cada grupo
     * la verificación del ATC de los medicamentos que llegan sin él (lotes de 20) y la criba 4.1
     * (lotes de 12). Cada nivel tenía su propio tope y se multiplicaban: con el índice ATC ausente
     * o caducado —`loadAtcIndex` lo descarta a los 3 días— eran 4 × 20 = 80 peticiones a la vez. Y
     * no había plazo total: 297 fichas con CIMA colgado son 25 tandas de 15 s.
     *
     * Ahora todas las peticiones de la búsqueda pasan por UN limitador (`limitador`, que aplica
     * `_request`) y llevan UNA señal con plazo total (`signal`, combinada con la de quien llama si
     * trae una). Agotado el plazo, lo que falte NO se convierte en cero: los grupos que no
     * respondieron constan como `timeout` y las fichas sin leer entran como no verificadas por
     * tiempo. `liberar()` desarma el plazo; hay que llamarlo siempre al terminar.
     */
    _presupuestoPeticiones(options = {}, plazoMs = CimaAPI.INDICACION_PRESUPUESTO_MS) {
        const limitador = options.limitador || CimaAPI.crearLimitador(CimaAPI.INDICACION_MAX_PETICIONES);
        let reloj = null;
        let plazo = null;
        if (typeof AbortController !== 'undefined') {
            const ctrl = new AbortController();
            reloj = setTimeout(() => {
                const err = new Error(`Se agotó el tiempo total de la búsqueda (${Math.round(plazoMs / 1000)} s)`);
                err.name = 'TimeoutError';
                err.code = 'TIMEOUT';
                err.presupuesto = true;
                ctrl.abort(err);
            }, plazoMs);
            plazo = ctrl.signal;
        }
        const senales = [options.signal, plazo].filter(Boolean);
        const signal = senales.length > 1 && typeof AbortSignal !== 'undefined' && AbortSignal.any
            ? AbortSignal.any(senales)
            : senales[0];
        return { limitador, signal, liberar: () => { if (reloj) clearTimeout(reloj); } };
    }

    /**
     * Semáforo de peticiones: como mucho `max` a la vez; el resto espera turno en orden de
     * llegada. Un turno que espera y cuya señal se aborta sale de la cola con el motivo de la
     * señal, sin llegar a pedir nada. Lo usa `_request` cuando recibe `options.limitador`.
     */
    static crearLimitador(max) {
        let activos = 0;
        const cola = [];
        const motivo = (signal) => signal.reason
            ?? Object.assign(new Error('Petición cancelada'), { name: 'AbortError' });
        return {
            max,
            get activos() { return activos; },
            get enCola() { return cola.length; },
            adquirir(signal) {
                if (signal?.aborted) return Promise.reject(motivo(signal));
                if (activos < max) { activos += 1; return Promise.resolve(); }
                return new Promise((resolve, reject) => {
                    const turno = { resolve, signal, alAbortar: null };
                    if (signal?.addEventListener) {
                        turno.alAbortar = () => {
                            const i = cola.indexOf(turno);
                            if (i >= 0) { cola.splice(i, 1); reject(motivo(signal)); }
                        };
                        signal.addEventListener('abort', turno.alAbortar, { once: true });
                    }
                    cola.push(turno);
                });
            },
            soltar() {
                const turno = cola.shift();
                if (!turno) { activos -= 1; return; }
                // El hueco pasa directamente al siguiente: `activos` no cambia.
                if (turno.alAbortar) turno.signal.removeEventListener('abort', turno.alAbortar);
                turno.resolve();
            },
        };
    }

    /**
     * Espera `promesa` mientras `signal` no se aborte; si se aborta antes, rechaza con su motivo
     * (el plazo agotado, `code: 'TIMEOUT'`, o la cancelación, `AbortError`). La promesa sigue su
     * curso: es para cargas COMPARTIDAS, como el índice ATC, que otras búsquedas aprovechan.
     */
    static _esperarConSenal(promesa, signal) {
        if (!signal?.addEventListener) return promesa;
        const motivo = () => signal.reason
            ?? Object.assign(new Error('Petición cancelada'), { name: 'AbortError' });
        if (signal.aborted) return Promise.reject(motivo());
        return new Promise((resolve, reject) => {
            const alAbortar = () => reject(motivo());
            signal.addEventListener('abort', alAbortar, { once: true });
            promesa.then(
                (valor) => { signal.removeEventListener('abort', alAbortar); resolve(valor); },
                (error) => { signal.removeEventListener('abort', alAbortar); reject(error); },
            );
        });
    }

    /**
     * Consulta varios grupos ATC y DICE cuáles respondieron.
     *
     * Hasta el 2026-11-02 un grupo cuya consulta fallaba (CIMA colgado, un 503 del Worker) se
     * descartaba con un `console.warn` y la lista se pintaba como si estuviera completa; si fallaban
     * todos, la pantalla decía «Sin resultados». Reproducido por Codex: A falla en la página 2, B
     * responde, y la lista final trae solo B, sin ningún rastro de A. En una búsqueda por indicación
     * eso es lo peor que puede pasar: el clínico no echa de menos lo que no sabe que falta.
     *
     * Un grupo que falla a mitad (página 1 sí, página 2 no) cuenta como fallido entero y lo recibido
     * se descarta: rescatar páginas sueltas sería otro contrato, y aquí basta con declararlo.
     *
     * `consulta` viaja con los datos de la búsqueda, así que sobrevive a facetas y repintados, y de
     * ella leen la cabecera, el aviso de lista incompleta, el reintento y el panel de IA.
     * `candidatos` son los nregistro que salieron de los grupos ANTES de cualquier filtro: el
     * reintento los usa para no volver a contar en la criba 4.1 lo que ya se cribó.
     *
     * Si ningún grupo responde, lanza `CONSULTA_FALLIDA`: un fallo total es un error de consulta,
     * nunca un cero. «Sin resultados» solo puede decirlo una búsqueda que se completó.
     *
     * Motivos de `fallidos`: `error` y `timeout` (no respondió; sus medicamentos no están),
     * `incompleto` (llegó cortado; tampoco están) y `sin-verificar` (respondió, pero de
     * `sinVerificar` medicamentos no se pudo comprobar el ATC: lo verificado SÍ está).
     *
     * @returns {Promise<{resultados: Array, consulta: {intentados: string[], completos: string[],
     *   fallidos: Array<{atc: string, motivo: string, sinVerificar?: number}>, candidatos: string[]}}>}
     */
    async _consultarGruposATC(atcCodes, options = {}) {
        // Las peticiones de TODOS los grupos, también las de verificación de ATC que cada uno lanza
        // dentro, comparten un limitador y un plazo total (R5). Si quien llama no trae presupuesto
        // —sugerencia sin filtro, árbol ATC—, uno propio: antes solo el limitador, y esas consultas
        // seguían sin plazo (P2 de la revisión del delta).
        const propio = options.limitador ? null : this._presupuestoPeticiones(options);
        if (propio) options = { ...options, limitador: propio.limitador, signal: propio.signal };
        try {
            return await this._consultarGruposConPresupuesto(atcCodes, options);
        } finally {
            propio?.liberar();
        }
    }

    /** @private Cuerpo de `_consultarGruposATC`, con el presupuesto ya puesto. */
    async _consultarGruposConPresupuesto(atcCodes, options) {
        const completos = [];
        const fallidos = [];
        let allResults = [];
        // Hasta 4 grupos a la vez (22/11/2026). En serie, una indicación con muchos códigos ATC5
        // tardaba la suma de todos: «hipertensión» tiene 43 códigos (los 19 s con la caché caliente
        // y 76 s en frío que se midieron con 40 no los reprodujo Codex: varían código, caché y red;
        // no son un ensayo de rendimiento). Las respuestas se recogen por índice y se procesan después en
        // el orden de `atcCodes`, así que resultados, completos y fallidos salen igual que antes.
        const respuestas = new Array(atcCodes.length);
        let siguiente = 0;
        const trabajador = async () => {
            while (siguiente < atcCodes.length) {
                const i = siguiente++;
                try {
                    respuestas[i] = { results: await this.searchByATC(atcCodes[i], options) };
                } catch (error) {
                    respuestas[i] = { error };
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(4, atcCodes.length) }, trabajador));
        // Una cancelación deliberada de quien llama no es un grupo fallido: se propaga.
        const cancelada = respuestas.find(r => r?.error?.name === 'AbortError');
        if (cancelada) throw cancelada.error;
        for (let i = 0; i < atcCodes.length; i++) {
            const atcCode = atcCodes[i];
            try {
                if (respuestas[i].error) throw respuestas[i].error;
                const results = respuestas[i].results;
                // Respondió, pero hubo medicamentos cuyo ATC no se pudo comprobar (hallazgo 5 de
                // Fable): lo verificado se conserva y el grupo NO consta como completo.
                const sinVerificar = results.sinVerificar?.length || 0;
                if (sinVerificar) fallidos.push({ atc: atcCode, motivo: 'sin-verificar', sinVerificar });
                else completos.push(atcCode);
                if (results.resultados && results.resultados.length > 0) {
                    allResults = allResults.concat(results.resultados);
                }
            } catch (error) {
                console.warn(`Error searching ATC ${atcCode}:`, error);
                const motivo = error?.code === 'TIMEOUT' ? 'timeout'
                    : error?.code === 'LISTA_INCOMPLETA' ? 'incompleto' : 'error';
                fallidos.push({ atc: atcCode, motivo });
            }
        }

        // Eliminar duplicados por nregistro
        const seen = new Set();
        const resultados = allResults.filter(med => {
            if (seen.has(med.nregistro)) return false;
            seen.add(med.nregistro);
            return true;
        });

        const consulta = {
            intentados: [...atcCodes],
            completos,
            fallidos,
            candidatos: resultados.map(med => med.nregistro),
        };
        // Un grupo `sin-verificar` SÍ respondió: no cuenta para el fallo total.
        if (!completos.length && fallidos.length && fallidos.every(f => f.motivo !== 'sin-verificar')) {
            const err = new Error(`No se pudo consultar ninguno de los ${fallidos.length} grupos ATC`);
            err.code = 'CONSULTA_FALLIDA';
            err.consulta = consulta;
            throw err;
        }
        return { resultados, consulta };
    }

    /**
     * Filtra resultados por texto oficial de una sección de ficha técnica.
     * Se usa para indicaciones sensibles (p. ej. oncología), donde el ATC por sí solo
     * agrupa fármacos de muchos tumores distintos.
     *
     * TRES DESTINOS, y solo uno es «verificado» (R2 de la revisión de Codex, 22/11/2026):
     *  - CONFIRMADO: se leyó la sección y recoge el uso. Entra. Lleva `_sectionFuente`
     *    ('propia' u 'original', con `_sectionRegistro` si la ficha leída es la del registro
     *    original de una importación paralela).
     *  - DESCARTADO: se leyó y no lo recoge. Sale.
     *  - NO VERIFICABLE: no hubo texto que leer (ni propio ni del original) o la lectura falló.
     *    Entra igualmente —ocultar un fármaco que puede tener la indicación sería peor—, pero
     *    marcado `_sectionUnverified` con `_sectionMotivo` ('sin-texto', 'red' o 'tiempo'), y
     *    cuenta en `errors`.
     * Hasta hoy `summary.matched` sumaba confirmados y no verificables, y la cabecera decía
     * «verificados en ficha (4.1): 1 de 1» de una ficha que no se había podido leer. Ahora
     * `matched` = `confirmed`, y lo que queda en la lista es `shown`.
     *
     * El estado de cada medicamento se LIMPIA antes de cribarlo: el objeto puede venir de la caché
     * con la marca de una pasada anterior, y una revalidación con éxito no puede conservarla.
     *
     * `filter.atcScope` (opcional): la criba se aplica solo a los medicamentos con ATC bajo esos
     * prefijos; el resto entra sin leer su ficha y se cuenta en `sinCribar`. Ver `enAlcanceCriba`.
     *
     * `options`: `limitador` y `signal` de la búsqueda (R5, `_presupuestoPeticiones`). Sin ellos
     * —el reintento de grupos fallidos llama aquí directamente— se arma un presupuesto propio.
     * @private
     */
    async _filterIndicationResultsBySection(medications, filter, options = {}) {
        const section = filter.section || '4.1';
        const batchSize = filter.batchSize || 12;
        const propio = options.limitador ? null : this._presupuestoPeticiones(options);
        const red = propio
            ? { limitador: propio.limitador, signal: propio.signal }
            : { limitador: options.limitador, ...(options.signal ? { signal: options.signal } : {}) };
        const resultados = [];
        const enAlcance = medications.filter(med => CimaAPI.enAlcanceCriba(med, filter.atcScope)).length;
        const summary = {
            section,
            candidates: enAlcance,          // los que pasan por la criba
            checked: 0,                     // sección leída (confirmed + excluded)
            confirmed: 0,                   // leída y recoge el uso: en la lista
            excluded: 0,                    // leída y no lo recoge: fuera
            errors: 0,                      // no verificables: en la lista, SIN verificar
            sinTexto: 0,                    //   … porque no había texto que leer
            porFallo: 0,                    //   … porque falló la lectura (red)
            porTiempo: 0,                   //   … porque se agotó el tiempo
            porRespuesta: 0,                //   … porque CIMA devolvió otra cosa (otra sección, error)
            viaOriginal: 0,                 // confirmados con la ficha del registro original
            sinCribar: medications.length - enAlcance, // fuera de `atcScope`: en la lista sin leer
            shown: 0,                       // de los cribados, los que quedan (confirmed + errors)
            matched: 0,                     // = confirmed
        };
        const limpiar = (med) => {
            delete med._sectionUnverified;
            delete med._sectionMotivo;
            delete med._sectionFuente;
            delete med._sectionRegistro;
            delete med._sectionFueraCriba;
        };

        try {
            for (let i = 0; i < medications.length; i += batchSize) {
                const batch = medications.slice(i, i + batchSize);
                const checked = await Promise.all(batch.map(async (med) => {
                    limpiar(med);
                    // Fuera de `atcScope`: entra por su grupo, sin leer su ficha, y se marca para que el
                    // contexto de IA lo cuente aparte de lo confirmado (P2 de la revisión del delta).
                    if (!CimaAPI.enAlcanceCriba(med, filter.atcScope)) {
                        med._sectionFueraCriba = true;
                        return med;
                    }
                    // Importación paralela (sufijo IP, IP1…): CIMA no le segmenta la ficha y responde
                    // con éxito `{"error":"No existen secciones…"}`. `leerSeccionCriba` prueba entonces
                    // la del registro original. Hasta el 21/11/2026 ese vacío se leía como «no casa» y
                    // la presentación desaparecía sin aviso (MIRAPEXIN 0,7 MG 97051006IP en «piernas
                    // inquietas»).
                    const lectura = await CimaAPI.leerSeccionCriba(med.nregistro,
                        (nregistro) => this._docSeccionCruda(nregistro, section, 1, red), section);
                    if (lectura.estado === 'texto') {
                        summary.checked++;
                        if (!CimaAPI.casaFiltroSeccion(lectura.texto, filter)) {
                            summary.excluded++;
                            return null;
                        }
                        summary.confirmed++;
                        med._sectionFuente = lectura.fuente;
                        if (lectura.fuente === 'original') {
                            summary.viaOriginal++;
                            med._sectionRegistro = lectura.registro;
                        }
                        return med;
                    }
                    // Fail-open: no poder leer la ficha no es una ficha sin la indicación. Se incluye
                    // marcado, se cuenta y la pantalla lo dice (cabecera, tarjeta y contexto de IA).
                    summary.errors++;
                    if (lectura.estado === 'sin-texto') summary.sinTexto++;
                    else if (lectura.motivo === 'tiempo') summary.porTiempo++;
                    else if (lectura.motivo === 'respuesta') summary.porRespuesta++;
                    else summary.porFallo++;
                    med._sectionUnverified = true;
                    med._sectionMotivo = lectura.motivo;
                    return med;
                }));

                resultados.push(...checked.filter(Boolean));
            }
        } finally {
            propio?.liberar();
        }

        summary.matched = summary.confirmed;
        summary.shown = summary.confirmed + summary.errors;
        return { resultados, summary };
    }

    /**
     * Registros donde buscar la ficha de una importación paralela, en orden: el número sin el
     * sufijo («97051006IP» → «97051006», «04276007IP1» → «04276007») y, si acaba en letra, también
     * sin ella («98069001AIP4» → «98069001A», «98069001»: el de Plavix es el segundo). Vacío si
     * no es una importación. Mismo marcador que `MedCheckApp._esImportacionParalela`.
     */
    static _registrosOriginalesDeImportacion(nregistro) {
        const m = /^(.+?)IP\d*\s*$/i.exec(String(nregistro || '').trim());
        if (!m) return [];
        const sinLetra = m[1].replace(/[a-z]+$/i, '');
        return sinLetra && sinLetra !== m[1] ? [m[1], sinLetra] : [m[1]];
    }

    // Ayudantes de instancia de la criba: delegan en las funciones ESTÁTICAS del contrato de lectura
    // (`normalizarTextoCriba`, `terminoEnTextoCriba`), que son las que usa también el auditor.
    _normalizeSectionFilterTerms(terms) {
        return (Array.isArray(terms) ? terms : [terms])
            .filter(Boolean)
            .map(term => CimaAPI.normalizarTextoCriba(term));
    }

    _normalizeSectionFilterText(value) {
        return CimaAPI.normalizarTextoCriba(value);
    }

    _matchesSectionFilter(text, includeAny, includeAll, excludeAny) {
        const has = (term) => CimaAPI.terminoEnTextoCriba(text, term);
        if (includeAll.length > 0 && !includeAll.every(has)) return false;
        if (includeAny.length > 0 && !includeAny.some(has)) return false;
        if (excludeAny.length > 0 && excludeAny.some(has)) return false;
        return includeAny.length > 0 || includeAll.length > 0;
    }

    /** @private Ver `CimaAPI.terminoEnTextoCriba`. */
    _sectionTermInText(text, term) {
        return CimaAPI.terminoEnTextoCriba(text, term);
    }

    /**
     * Busca coincidencias en el diccionario clínico reducido
     * Solo contiene: síndromes multi-ATC, abreviaturas españolas, términos coloquiales
     * @param {string} query - Término normalizado
     * @returns {Array} Coincidencias ordenadas por relevancia
     */
    findClinicalDictionaryMatches(query, { suggest = false } = {}) {
        const matches = [];

        // Normalize query (should already be normalized, but ensure)
        const normalizedQuery = query.toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/-/g, ' ');

        // Prefijo de palabra: alguna palabra del texto empieza por la query. Se usa SOLO para
        // sugerir entradas matchMode:'exact' en el autocomplete (descubribilidad de 'cancer',
        // 'prostata', 'linfoma'... sin el ruido de subcadena que tendria un includes()).
        const wordPrefix = (text) => normalizedQuery.length >= 3 &&
            text.split(/[\s\-/]+/).some(w => w.startsWith(normalizedQuery));

        for (const [term, data] of Object.entries(CimaAPI.CLINICAL_DICTIONARY)) {
            // Normalize dictionary term for comparison
            const normalizedTerm = term.toLowerCase()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/-/g, ' ');
            const exactOnly = data.matchMode === 'exact';

            // Coincidencia exacta
            if (normalizedTerm === normalizedQuery) {
                matches.unshift({ ...data, term, score: 100 });
                continue;
            }

            // Coincidencia parcial sobre el TÉRMINO (>=4 chars), en dos niveles con doctrina distinta:
            // - Prefijo de palabra ("depre"→depresión): score 80, puede ejecutar la búsqueda real.
            // - Subcadena INTERIOR ("presión"→de·presión): score 60, SOLO sugerencia. Nunca decide
            //   en silencio una lista farmacológica: con includes() a 80, "presión" ejecutaba
            //   depresión por delante de hipertensión/glaucoma (sinónimos curados, 70). La entrada
            //   se sigue evaluando por sinónimos; la sugerencia 60 solo se emite si no casó ninguno.
            let interiorSubstring = false;
            if (!exactOnly && normalizedQuery.length >= 4 && normalizedTerm.includes(normalizedQuery)) {
                if (wordPrefix(normalizedTerm)) {
                    matches.push({ ...data, term, score: 80 });
                    continue;
                }
                interiorSubstring = true;
            }

            // En modo sugerencia, las entradas exact también se PROPONEN por prefijo de palabra
            // del término. Solo propone: la búsqueda real (searchByIndication, sin suggest) sigue
            // exigiendo término o sinónimo exacto, y el clic ejecuta su ATC + filtro 4.1 concretos.
            if (suggest && exactOnly && wordPrefix(normalizedTerm)) {
                matches.push({ ...data, term, score: 78 });
                continue;
            }

            // Buscar en sinónimos por COINCIDENCIA DE PALABRA, no de subcadena: el sinónimo casa si
            // es igual a la query o si alguna de sus PALABRAS empieza por la query (>=4 chars). Evita
            // que un término genérico (p. ej. 'dolor') arrastre indicaciones cuyo sinónimo lo contenía
            // en mitad de una frase descriptiva, y el 'ic' dentro de 'ansioliticos'.
            let synonymMatched = false;
            if (data.synonyms) {
                for (const syn of data.synonyms) {
                    const normalizedSyn = syn.toLowerCase()
                        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/-/g, ' ');

                    // B\u00fasqueda real con entrada exact: solo sin\u00f3nimo id\u00e9ntico. En modo sugerencia
                    // las exact pasan por la rama de prefijo de palabra (descubribilidad segura).
                    if (exactOnly && !suggest) {
                        if (normalizedSyn === normalizedQuery) {
                            matches.push({ ...data, term, score: 70 });
                            synonymMatched = true;
                            break;
                        }
                    } else if (normalizedSyn.length >= 4) {
                        const wordMatch = normalizedSyn === normalizedQuery ||
                            (normalizedQuery.length >= 4 &&
                             normalizedSyn.split(/[\s\-/]+/).some(w => w.startsWith(normalizedQuery)));
                        if (wordMatch) {
                            matches.push({ ...data, term, score: 70 });
                            synonymMatched = true;
                            break;
                        }
                    } else if (normalizedSyn === normalizedQuery) {
                        // Short synonyms only match exactly
                        matches.push({ ...data, term, score: 70 });
                        synonymMatched = true;
                        break;
                    }
                }
            }

            // Subcadena interior: descubribilidad en el autocomplete (60, bajo el sin\u00f3nimo curado),
            // nunca en la b\u00fasqueda real. Los casos leg\u00edtimos deben curarse como sin\u00f3nimo expl\u00edcito.
            if (suggest && interiorSubstring && !synonymMatched) {
                matches.push({ ...data, term, score: 60 });
            }
        }

        // Orden determinista: score y, a igualdad, alfabético del término. Sin el segundo
        // criterio, los empates heredaban el orden de inserción del JSON de la ontología
        // (hipotiroidismo vs hipertiroidismo dependía de cómo estuviera escrito el archivo).
        matches.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term, 'es'));
        return matches;
    }

    /**
     * Clave del "plan de ejecución" de un match de indicación: qué ATC se consultan y con
     * qué filtro 4.1. Dos matches con la misma clave son intercambiables para el usuario.
     * @private
     */
    _indicationPlanKey(match) {
        const atc = (Array.isArray(match.atc) ? [...match.atc] : [match.atc]).sort();
        const filter = match.section41Filter || match.sectionFilter || null;
        return JSON.stringify({ atc, filter });
    }

    /**
     * Decide qué hacer con los matches del diccionario en una búsqueda real:
     * - execute: la query determina UN plan inequívoco (término exacto, o una sola lectura visible).
     * - ambiguous: el prefijo abre varias lecturas en pantalla → debe elegir el usuario.
     *
     * La decisión ejecutar-vs-preguntar se toma sobre el conjunto VISIBLE (lo que el usuario ve en
     * el autocomplete = `suggestMatches`), NO sobre el conjunto real (`matches`). Mirar solo el
     * grupo de score máximo del conjunto real dejaba autoejecutar un único líder no-exact aunque el
     * autocomplete mostrase un menú: "anti" ejecutaba anticoncepción (80) pese a ofrecer anti-TNF,
     * anti-VEGF, antibióticos... (78); "pulmonar" ejecutaba trombosis pese a ofrecer fibrosis e
     * hipertensión pulmonar (revisión cruzada Codex 2026-07-24). Si el prefijo tiene varios planes
     * plausibles en pantalla, preguntar — aunque uno puntúe 80 y los demás 78/70.
     *
     * Las coincidencias de subcadena interior (score 60, p. ej. "onicomicosis" por "micosis") son
     * textuales aproximadas, no lecturas clínicas equivalentes: se siguen OFRECIENDO en la pantalla
     * de elección (candidates = conjunto visible completo), pero NO cuentan como plan competidor
     * para decidir la ambigüedad — si no, "micosis" dejaría de ejecutar candidiasis.
     * Puro y síncrono: lo cubren los tests de scripts/medcheck-test-matcher.mjs.
     */
    resolveIndicationCandidates(matches, suggestMatches = null) {
        if (!matches || matches.length === 0) return { mode: 'none' };
        // Término exacto (la query ES el término): un único plan por definición, ejecuta sin preguntar.
        if (matches[0].score === 100) return { mode: 'execute', match: matches[0] };

        const visible = suggestMatches && suggestMatches.length ? suggestMatches : matches;
        // Planes competidores = lecturas visibles con score > 60 (excluye la subcadena aproximada).
        const deciding = visible.filter((m) => m.score > 60);
        const plans = new Set(deciding.map((m) => this._indicationPlanKey(m)));
        if (plans.size > 1) {
            return { mode: 'ambiguous', candidates: visible };
        }
        return { mode: 'execute', match: matches[0] };
    }

    /**
     * Busca en AMBAS fuentes para autocompletado
     * Combina diccionario clínico + nombres ATC del cache
     * @param {string} query - Término de búsqueda
     * @returns {Array} Matches combinados
     */
    findIndicationMatches(query) {
        // Primero matches del diccionario clínico. suggest:true habilita la descubribilidad por
        // prefijo de palabra de las entradas exact (cáncer, biológicos...) SOLO como sugerencia.
        const clinicalMatches = this.findClinicalDictionaryMatches(query, { suggest: true });

        // Nota: Para ATC names, usamos versión síncrona (cache ya cargado)
        // Si el cache no está listo, solo devolvemos clinical matches
        const atcMatches = this._findATCNameMatchesSync(query);

        // Combinar y ordenar por score
        const combined = [...clinicalMatches, ...atcMatches];
        combined.sort((a, b) => b.score - a.score);

        // Eliminar duplicados por código ATC
        const seen = new Set();
        return combined.filter(m => {
            const key = m.source === 'atc-cache'
                ? `atc:${m.atc}`
                : `clinical:${m.term || m.label || (Array.isArray(m.atc) ? m.atc.join(',') : m.atc)}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }

    /**
     * Versión síncrona de searchATCByName para autocompletado
     * @private
     */
    _findATCNameMatchesSync(query) {
        // Use cache if available, otherwise use static fallback
        const dataSource = (this._atcCache && this._atcCache.length > 0)
            ? this._atcCache
            : CimaAPI.STATIC_ATC_FALLBACK;

        if (!dataSource || dataSource.length === 0) return [];

        const normalizedQuery = query.toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

        const matches = [];

        for (const item of dataSource) {
            const code = item.codigo;
            const codeLen = code?.length || 0;

            // Solo grupos terapéuticos (nivel 3-5), no principios activos
            if (codeLen < 3 || codeLen > 5) continue;

            const nombre = (item.nombre || '').toLowerCase()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

            if (nombre.includes(normalizedQuery) || normalizedQuery.includes(nombre)) {
                matches.push({
                    atc: code,
                    label: item.nombre,
                    term: item.nombre.toLowerCase(),
                    score: nombre === normalizedQuery ? 90 : 65,
                    source: 'atc-cache'
                });
            }
        }

        matches.sort((a, b) => b.score - a.score);
        return matches.slice(0, 5);
    }

    /**
     * Catálogo ATC de emergencia - grupos terapéuticos más buscados
     * Se usa cuando la API de CIMA falla
     */
    static STATIC_ATC_FALLBACK = [
        // Cardiovascular
        { codigo: 'C02', nombre: 'ANTIHIPERTENSIVOS' },
        { codigo: 'C03', nombre: 'DIURETICOS' },
        { codigo: 'C07', nombre: 'BETABLOQUEANTES' },
        { codigo: 'C08', nombre: 'BLOQUEANTES DE CANALES DE CALCIO' },
        { codigo: 'C09', nombre: 'AGENTES QUE ACTUAN SOBRE SISTEMA RENINA-ANGIOTENSINA' },
        { codigo: 'C09A', nombre: 'INHIBIDORES ECA' },
        { codigo: 'C09C', nombre: 'ANTAGONISTAS DE ANGIOTENSINA II' },
        { codigo: 'C10', nombre: 'HIPOLIPEMIANTES' },
        { codigo: 'B01A', nombre: 'ANTITROMBOTICOS' },
        // Sistema nervioso
        { codigo: 'N02', nombre: 'ANALGESICOS' },
        { codigo: 'N02A', nombre: 'OPIOIDES' },
        { codigo: 'N02B', nombre: 'OTROS ANALGESICOS Y ANTIPIRETICOS' },
        { codigo: 'N03', nombre: 'ANTIEPILEPTICOS' },
        { codigo: 'N05A', nombre: 'ANTIPSICOTICOS' },
        { codigo: 'N05B', nombre: 'ANSIOLITICOS' },
        { codigo: 'N05C', nombre: 'HIPNOTICOS Y SEDANTES' },
        { codigo: 'N06A', nombre: 'ANTIDEPRESIVOS' },
        { codigo: 'N06AA', nombre: 'INHIBIDORES NO SELECTIVOS DE LA RECAPTACION DE MONOAMINAS' },
        { codigo: 'N06AB', nombre: 'INHIBIDORES SELECTIVOS DE LA RECAPTACION DE SEROTONINA' },
        // Metabolismo
        { codigo: 'A10', nombre: 'ANTIDIABETICOS' },
        { codigo: 'A10A', nombre: 'INSULINAS' },
        { codigo: 'A10B', nombre: 'ANTIDIABETICOS ORALES' },
        { codigo: 'A10BK', nombre: 'INHIBIDORES DEL COTRANSPORTADOR SODIO-GLUCOSA 2 (SGLT2)' },
        { codigo: 'A10BJ', nombre: 'ANALOGOS DEL GLP-1' },
        { codigo: 'A02B', nombre: 'ANTIULCEROSOS' },
        { codigo: 'A02BC', nombre: 'INHIBIDORES DE LA BOMBA DE PROTONES' },
        // Musculoesquelético
        { codigo: 'M01', nombre: 'ANTIINFLAMATORIOS Y ANTIREUMATICOS' },
        { codigo: 'M01A', nombre: 'ANTIINFLAMATORIOS NO ESTEROIDEOS (AINES)' },
        { codigo: 'M05B', nombre: 'MEDICAMENTOS PARA OSTEOPOROSIS' },
        // Respiratorio
        { codigo: 'R03', nombre: 'ANTIASTMATICOS' },
        { codigo: 'R03A', nombre: 'ADRENERGICOS INHALATORIOS' },
        { codigo: 'R03B', nombre: 'CORTICOIDES INHALATORIOS' },
        { codigo: 'R06', nombre: 'ANTIHISTAMINICOS' },
        // Antiinfecciosos
        { codigo: 'J01', nombre: 'ANTIBACTERIANOS DE USO SISTEMICO' },
        { codigo: 'J01C', nombre: 'PENICILINAS' },
        { codigo: 'J01D', nombre: 'CEFALOSPORINAS' },
        { codigo: 'J01F', nombre: 'MACROLIDOS Y LINCOSAMIDAS' },
        { codigo: 'J01M', nombre: 'QUINOLONAS' },
        // Hormonas
        { codigo: 'H02', nombre: 'CORTICOSTEROIDES SISTEMICOS' },
        { codigo: 'H03', nombre: 'TERAPIA TIROIDEA' },
        // Dermatología
        { codigo: 'D01', nombre: 'ANTIFUNGICOS DERMATOLOGICOS' },
        { codigo: 'D02', nombre: 'EMOLIENTES Y PROTECTORES' },
        { codigo: 'D05', nombre: 'ANTIPSORIATICOS' },
        { codigo: 'D06', nombre: 'ANTIBIOTICOS Y QUIMIOTERAPICOS DERMATOLOGICOS' },
        { codigo: 'D07', nombre: 'CORTICOSTEROIDES TOPICOS' },
        { codigo: 'D10', nombre: 'ANTIACNEICOS' },
        { codigo: 'D10A', nombre: 'PREPARADOS ANTIACNE TOPICOS' },
        // Ginecología
        { codigo: 'G01', nombre: 'ANTIINFECCIOSOS Y ANTISEPTICOS GINECOLOGICOS' },
        { codigo: 'G01A', nombre: 'ANTIINFECCIOSOS VAGINALES' },
        { codigo: 'G02', nombre: 'OTROS GINECOLOGICOS' },
        { codigo: 'G03', nombre: 'HORMONAS SEXUALES' },
        { codigo: 'G03A', nombre: 'ANTICONCEPTIVOS HORMONALES' },
        { codigo: 'G04', nombre: 'UROLOGICOS' },
        { codigo: 'G04B', nombre: 'OTROS UROLOGICOS (PROSTATA)' },
        { codigo: 'G04C', nombre: 'HIPERPLASIA PROSTATICA BENIGNA' },
        // Oftalmología
        { codigo: 'S01', nombre: 'OFTALMOLOGICOS' },
        { codigo: 'S01A', nombre: 'ANTIINFECCIOSOS OFTALMICOS' },
        { codigo: 'S01E', nombre: 'ANTIGLAUCOMATOSOS' },
        // Antifúngicos sistémicos
        { codigo: 'J02', nombre: 'ANTIMICOTICOS SISTEMICOS' },
        // Antivirales
        { codigo: 'J05', nombre: 'ANTIVIRALES DE USO SISTEMICO' },
        // Otros
        { codigo: 'L01', nombre: 'ANTINEOPLASICOS' },
        { codigo: 'L04', nombre: 'INMUNOSUPRESORES' },
        { codigo: 'P01', nombre: 'ANTIPROTOZOARIOS' },
        { codigo: 'P02', nombre: 'ANTIHELMINTICOS' }
    ];

    /**
     * DICCIONARIO CLÍNICO REDUCIDO
     * Solo términos que:
     * 1. Agrupan múltiples ATCs por síndrome/indicación clínica
     * 2. Son abreviaturas o sinónimos españoles que no existen en ATC
     * Para términos que coinciden con nombres ATC, se busca directamente en el cache
     */
    // Ontología clínica externalizada a assets/data/clinical-ontology.json (fuente única editable).
    // Arranca vacía y se rellena con _loadClinicalOntology() (precargado en el constructor). Si el
    // fetch falla, queda vacía y la búsqueda por indicación cae al matching por nombre ATC del caché.
    static CLINICAL_DICTIONARY = {};

    /**
     * Mantener compatibilidad con código existente que referencia INDICATION_DICTIONARY
     * Alias al nuevo CLINICAL_DICTIONARY
     */
    static get INDICATION_DICTIONARY() {
        return this.CLINICAL_DICTIONARY;
    }

    /**
     * Categorías ATC principales para navegación drill-down
     * Subcategorías a nivel 2 (3 caracteres) para estructura uniforme
     */
    static ATC_CATEGORIES = [
        {
            code: 'A', name: 'Digestivo y Metabolismo', icon: 'utensils',
            subcategories: [
                {
                    code: 'A02', name: 'Antiácidos y antiulcerosos',
                    subcategories: [
                        { code: 'A02A', name: 'Antiácidos' },
                        {
                            code: 'A02B', name: 'Antiulcerosos',
                            subcategories: [
                                { code: 'A02BA', name: 'Antagonistas H2 (ranitidina, famotidina)' },
                                { code: 'A02BC', name: 'IBP (omeprazol, pantoprazol)' }
                            ]
                        }
                    ]
                },
                {
                    code: 'A03', name: 'Antiespasmódicos',
                    subcategories: [
                        { code: 'A03A', name: 'Antiespasmódicos anticolinérgicos' },
                        { code: 'A03B', name: 'Belladona y derivados' },
                        { code: 'A03F', name: 'Procinéticos (metoclopramida, domperidona)' }
                    ]
                },
                {
                    code: 'A06', name: 'Laxantes',
                    subcategories: [
                        { code: 'A06A', name: 'Laxantes' }
                    ]
                },
                {
                    code: 'A07', name: 'Antidiarreicos',
                    subcategories: [
                        { code: 'A07A', name: 'Antiinfecciosos intestinales' },
                        { code: 'A07D', name: 'Antipropulsivos (loperamida)' },
                        { code: 'A07E', name: 'Antiinflamatorios intestinales' },
                        { code: 'A07X', name: 'Otros antidiarreicos' }
                    ]
                },
                {
                    code: 'A10', name: 'Antidiabéticos',
                    subcategories: [
                        { code: 'A10A', name: 'Insulinas' },
                        {
                            code: 'A10B', name: 'Antidiabéticos orales',
                            subcategories: [
                                { code: 'A10BA', name: 'Biguanidas (metformina)' },
                                { code: 'A10BB', name: 'Sulfonilureas' },
                                { code: 'A10BD', name: 'Combinaciones orales' },
                                { code: 'A10BH', name: 'Inhibidores DPP-4 (gliptinas)' },
                                { code: 'A10BJ', name: 'Agonistas GLP-1 (semaglutida, etc)' },
                                { code: 'A10BK', name: 'Inhibidores SGLT2 (empagliflozina, etc)' }
                            ]
                        }
                    ]
                },
                { code: 'A11', name: 'Vitaminas' },
                { code: 'A12', name: 'Suplementos minerales' }
            ]
        },
        {
            code: 'B', name: 'Sangre', icon: 'tint',
            subcategories: [
                {
                    code: 'B01', name: 'Antitrombóticos',
                    subcategories: [
                        {
                            code: 'B01A', name: 'Antitrombóticos',
                            subcategories: [
                                { code: 'B01AA', name: 'Antagonistas vitamina K (acenocumarol)' },
                                { code: 'B01AB', name: 'Heparinas' },
                                { code: 'B01AC', name: 'Antiagregantes (AAS, clopidogrel)' },
                                { code: 'B01AE', name: 'Inhibidores trombina (dabigatrán)' },
                                { code: 'B01AF', name: 'Inhibidores Xa (rivaroxaban, apixaban)' }
                            ]
                        }
                    ]
                },
                { code: 'B02', name: 'Antihemorrágicos' },
                {
                    code: 'B03', name: 'Antianémicos',
                    subcategories: [
                        { code: 'B03A', name: 'Preparados de hierro' },
                        { code: 'B03B', name: 'Vitamina B12 y ácido fólico' }
                    ]
                },
                { code: 'B05', name: 'Sustitutos de sangre' }
            ]
        },
        {
            code: 'C', name: 'Cardiovascular', icon: 'heartbeat',
            subcategories: [
                {
                    code: 'C01', name: 'Terapia cardíaca',
                    subcategories: [
                        { code: 'C01A', name: 'Glucósidos cardíacos' },
                        { code: 'C01B', name: 'Antiarrítmicos' },
                        { code: 'C01D', name: 'Vasodilatadores cardíacos' }
                    ]
                },
                {
                    code: 'C02', name: 'Antihipertensivos',
                    subcategories: [
                        { code: 'C02A', name: 'Antiadrenérgicos centrales (clonidina, metildopa)' },
                        { code: 'C02C', name: 'Antiadrenérgicos periféricos (doxazosina, prazosina)' },
                        { code: 'C02D', name: 'Vasodilatadores directos (hidralazina, minoxidil)' },
                        { code: 'C02K', name: 'Otros antihipertensivos' },
                        { code: 'C02L', name: 'Antihipertensivos combinados' }
                    ]
                },
                {
                    code: 'C03', name: 'Diuréticos',
                    subcategories: [
                        { code: 'C03A', name: 'Diuréticos de techo bajo' },
                        { code: 'C03B', name: 'Tiazidas' },
                        { code: 'C03C', name: 'Diuréticos de asa' },
                        { code: 'C03D', name: 'Ahorradores potasio' }
                    ]
                },
                {
                    code: 'C07', name: 'Betabloqueantes',
                    subcategories: [
                        {
                            code: 'C07A', name: 'Betabloqueantes',
                            subcategories: [
                                { code: 'C07AA', name: 'No selectivos (propranolol, sotalol)' },
                                { code: 'C07AB', name: 'Selectivos (atenolol, bisoprolol, metoprolol, nebivolol)' },
                                { code: 'C07AG', name: 'Alfa y beta bloqueantes (carvedilol)' }
                            ]
                        }
                    ]
                },
                {
                    code: 'C08', name: 'Calcioantagonistas',
                    subcategories: [
                        { code: 'C08C', name: 'Dihidropiridinas (amlodipino, nifedipino, lercanidipino)' },
                        { code: 'C08D', name: 'No dihidropiridinas (verapamilo, diltiazem)' }
                    ]
                },
                {
                    code: 'C09', name: 'Sist. Renina-Angiotensina',
                    subcategories: [
                        {
                            code: 'C09A', name: 'IECA',
                            subcategories: [
                                { code: 'C09AA', name: 'IECA solos' },
                                { code: 'C09AB', name: 'IECA + calcioantagonistas' }
                            ]
                        },
                        { code: 'C09B', name: 'IECA + diuréticos' },
                        {
                            code: 'C09C', name: 'ARA-II',
                            subcategories: [
                                { code: 'C09CA', name: 'ARA-II solos' }
                            ]
                        },
                        { code: 'C09D', name: 'ARA-II + diuréticos' }
                    ]
                },
                {
                    code: 'C10', name: 'Hipolipemiantes',
                    subcategories: [
                        {
                            code: 'C10A', name: 'Hipolipemiantes',
                            subcategories: [
                                { code: 'C10AA', name: 'Estatinas' },
                                { code: 'C10AB', name: 'Fibratos' },
                                { code: 'C10AX', name: 'Otros (ezetimiba)' }
                            ]
                        }
                    ]
                }
            ]
        },
        {
            code: 'D', name: 'Dermatología', icon: 'hand-sparkles',
            subcategories: [
                { code: 'D01', name: 'Antifúngicos tópicos' },
                { code: 'D04', name: 'Antipruriginosos' },
                { code: 'D05', name: 'Antipsoriásicos' },
                { code: 'D06', name: 'Antibióticos tópicos' },
                {
                    code: 'D07', name: 'Corticoides tópicos',
                    subcategories: [
                        {
                            code: 'D07A', name: 'Corticoides solos',
                            subcategories: [
                                { code: 'D07AA', name: 'Potencia baja (hidrocortisona)' },
                                { code: 'D07AB', name: 'Potencia media (clobetasona, fluocinolona)' },
                                { code: 'D07AC', name: 'Potencia alta (betametasona, mometasona)' },
                                { code: 'D07AD', name: 'Potencia muy alta (clobetasol)' }
                            ]
                        },
                        { code: 'D07B', name: 'Corticoides + antisépticos' },
                        { code: 'D07C', name: 'Corticoides + antibióticos' }
                    ]
                },
                { code: 'D10', name: 'Antiacneicos' },
                { code: 'D11', name: 'Otros dermatológicos' }
            ]
        },
        {
            code: 'G', name: 'Genitourinario', icon: 'venus-mars',
            subcategories: [
                { code: 'G01', name: 'Antiinfecciosos ginecológicos' },
                { code: 'G02', name: 'Otros ginecológicos' },
                {
                    code: 'G03', name: 'Hormonas sexuales',
                    subcategories: [
                        {
                            code: 'G03A', name: 'Anticonceptivos hormonales',
                            subcategories: [
                                { code: 'G03AA', name: 'Progestágenos + estrógenos combinados fijos' },
                                { code: 'G03AB', name: 'Progestágenos + estrógenos secuenciales' },
                                { code: 'G03AC', name: 'Solo progestágenos (minipíldora, implantes)' }
                            ]
                        },
                        { code: 'G03B', name: 'Andrógenos' },
                        { code: 'G03C', name: 'Estrógenos' },
                        { code: 'G03D', name: 'Gestágenos' },
                        { code: 'G03F', name: 'Estrógenos + gestágenos' }
                    ]
                },
                {
                    code: 'G04', name: 'Urológicos',
                    subcategories: [
                        { code: 'G04B', name: 'Urológicos' },
                        {
                            code: 'G04C', name: 'Hiperplasia prostática',
                            subcategories: [
                                { code: 'G04CA', name: 'Alfa-bloqueantes (tamsulosina, alfuzosina, silodosina)' },
                                { code: 'G04CB', name: 'Inhibidores 5-alfa reductasa (finasterida, dutasterida)' },
                                { code: 'G04CX', name: 'Otros (combinaciones, fitoterapia)' }
                            ]
                        }
                    ]
                }
            ]
        },
        {
            code: 'H', name: 'Hormonas Sistémicas', icon: 'dna',
            subcategories: [
                { code: 'H01', name: 'Hormonas hipofisarias' },
                {
                    code: 'H02', name: 'Corticosteroides sistémicos',
                    subcategories: [
                        { code: 'H02A', name: 'Corticosteroides sistémicos' }
                    ]
                },
                {
                    code: 'H03', name: 'Terapia tiroidea',
                    subcategories: [
                        { code: 'H03A', name: 'Hormonas tiroideas' },
                        { code: 'H03B', name: 'Antitiroideos' }
                    ]
                },
                { code: 'H04', name: 'Hormonas pancreáticas' },
                { code: 'H05', name: 'Homeostasis del calcio' }
            ]
        },
        {
            code: 'J', name: 'Antiinfecciosos', icon: 'virus',
            subcategories: [
                {
                    code: 'J01', name: 'Antibacterianos sistémicos',
                    subcategories: [
                        { code: 'J01A', name: 'Tetraciclinas' },
                        {
                            code: 'J01C', name: 'Betalactámicos penicilinas',
                            subcategories: [
                                { code: 'J01CA', name: 'Penicilinas amplio espectro' },
                                { code: 'J01CE', name: 'Penicilinas sensibles betalactamasa' },
                                { code: 'J01CF', name: 'Penicilinas resistentes betalactamasa' },
                                { code: 'J01CR', name: 'Penicilinas + inhibidor betalactamasa' }
                            ]
                        },
                        {
                            code: 'J01D', name: 'Betalactámicos otros',
                            subcategories: [
                                { code: 'J01DB', name: 'Cefalosporinas 1ª gen' },
                                { code: 'J01DC', name: 'Cefalosporinas 2ª gen' },
                                { code: 'J01DD', name: 'Cefalosporinas 3ª gen' }
                            ]
                        },
                        { code: 'J01E', name: 'Sulfonamidas y trimetoprim' },
                        {
                            code: 'J01F', name: 'Macrólidos y lincosamidas',
                            subcategories: [
                                { code: 'J01FA', name: 'Macrólidos' },
                                { code: 'J01FF', name: 'Lincosamidas' }
                            ]
                        },
                        { code: 'J01G', name: 'Aminoglucósidos' },
                        {
                            code: 'J01M', name: 'Quinolonas',
                            subcategories: [
                                { code: 'J01MA', name: 'Fluoroquinolonas' }
                            ]
                        },
                        { code: 'J01X', name: 'Otros antibacterianos' }
                    ]
                },
                { code: 'J02', name: 'Antimicóticos sistémicos' },
                { code: 'J04', name: 'Antimicobacterianos' },
                {
                    code: 'J05', name: 'Antivirales sistémicos',
                    subcategories: [
                        { code: 'J05A', name: 'Antivirales acción directa' }
                    ]
                },
                { code: 'J06', name: 'Sueros e inmunoglobulinas' },
                { code: 'J07', name: 'Vacunas' }
            ]
        },
        {
            code: 'L', name: 'Antineoplásicos', icon: 'ribbon',
            subcategories: [
                { code: 'L01', name: 'Antineoplásicos' },
                { code: 'L02', name: 'Terapia endocrina' },
                { code: 'L03', name: 'Inmunoestimulantes' },
                {
                    code: 'L04', name: 'Inmunosupresores',
                    subcategories: [
                        {
                            code: 'L04A', name: 'Inmunosupresores',
                            subcategories: [
                                { code: 'L04AA', name: 'Inmunosupresores selectivos (leflunomida, teriflunomida)' },
                                { code: 'L04AB', name: 'Anti-TNF (adalimumab, etanercept, infliximab, golimumab)' },
                                { code: 'L04AC', name: 'Anti-IL (ustekinumab, secukinumab, ixekizumab, tocilizumab)' },
                                { code: 'L04AD', name: 'Inhibidores calcineurina (ciclosporina, tacrolimus)' },
                                { code: 'L04AX', name: 'Otros (azatioprina, metotrexato, micofenolato)' }
                            ]
                        }
                    ]
                }
            ]
        },
        {
            code: 'M', name: 'Musculoesquelético', icon: 'bone',
            subcategories: [
                {
                    code: 'M01', name: 'Antiinflamatorios',
                    subcategories: [
                        {
                            code: 'M01A', name: 'AINE',
                            subcategories: [
                                { code: 'M01AB', name: 'Derivados acético (diclofenaco, aceclofenaco)' },
                                { code: 'M01AC', name: 'Oxicams (piroxicam, meloxicam)' },
                                { code: 'M01AE', name: 'Derivados propiónicos (ibuprofeno, naproxeno, dexketoprofeno)' },
                                { code: 'M01AH', name: 'Coxibs (celecoxib, etoricoxib)' },
                                { code: 'M01AX', name: 'Otros AINE (nabumetona)' }
                            ]
                        }
                    ]
                },
                { code: 'M02', name: 'Tópicos para dolor' },
                { code: 'M03', name: 'Relajantes musculares' },
                {
                    code: 'M04', name: 'Antigotosos',
                    subcategories: [
                        {
                            code: 'M04A', name: 'Antigotosos',
                            subcategories: [
                                { code: 'M04AA', name: 'Inhibidores xantina oxidasa (alopurinol, febuxostat)' },
                                { code: 'M04AC', name: 'Colchicina y antiinflamatorios' }
                            ]
                        }
                    ]
                },
                {
                    code: 'M05', name: 'Terapia ósea',
                    subcategories: [
                        {
                            code: 'M05B', name: 'Antiosteoporóticos',
                            subcategories: [
                                { code: 'M05BA', name: 'Bifosfonatos (alendronato, risedronato, ibandronato)' },
                                { code: 'M05BB', name: 'Bifosfonatos + vitamina D' },
                                { code: 'M05BX', name: 'Otros (denosumab, teriparatida)' }
                            ]
                        }
                    ]
                }
            ]
        },
        {
            code: 'N', name: 'Sistema Nervioso', icon: 'brain',
            subcategories: [
                { code: 'N01', name: 'Anestésicos' },
                {
                    code: 'N02', name: 'Analgésicos',
                    subcategories: [
                        { code: 'N02A', name: 'Opioides' },
                        { code: 'N02B', name: 'Otros analgésicos y antipiréticos' },
                        { code: 'N02C', name: 'Antimigrañosos' }
                    ]
                },
                { code: 'N03', name: 'Antiepilépticos' },
                { code: 'N04', name: 'Antiparkinsonianos' },
                {
                    code: 'N05', name: 'Psicolépticos',
                    subcategories: [
                        { code: 'N05A', name: 'Antipsicóticos' },
                        {
                            code: 'N05B', name: 'Ansiolíticos',
                            subcategories: [
                                { code: 'N05BA', name: 'Benzodiacepinas ansiolíticos' },
                                { code: 'N05BE', name: 'Azapironas (buspirona)' },
                                { code: 'N05BX', name: 'Otros ansiolíticos' }
                            ]
                        },
                        {
                            code: 'N05C', name: 'Hipnóticos y sedantes',
                            subcategories: [
                                { code: 'N05CD', name: 'Benzodiacepinas hipnóticos' },
                                { code: 'N05CF', name: 'Fármacos Z (zolpidem, zopiclona)' },
                                { code: 'N05CH', name: 'Melatonina y análogos' }
                            ]
                        }
                    ]
                },
                {
                    code: 'N06', name: 'Psicoanalépticos',
                    subcategories: [
                        {
                            code: 'N06A', name: 'Antidepresivos',
                            subcategories: [
                                { code: 'N06AA', name: 'ADT (tricíclicos)' },
                                { code: 'N06AB', name: 'ISRS' },
                                { code: 'N06AX', name: 'Otros antidepresivos (IRSN, etc)' }
                            ]
                        },
                        { code: 'N06B', name: 'Psicoestimulantes/TDAH' },
                        { code: 'N06D', name: 'Antidemencia' }
                    ]
                },
                {
                    code: 'N07', name: 'Otros SNC',
                    subcategories: [
                        { code: 'N07A', name: 'Parasimpaticomiméticos' },
                        {
                            code: 'N07B', name: 'Tratamiento adicciones',
                            subcategories: [
                                { code: 'N07BA', name: 'Tratamiento tabaquismo (nicotina, vareniclina, citisiniclina)' },
                                { code: 'N07BB', name: 'Tratamiento dependencia alcohol (disulfiram, naltrexona)' },
                                { code: 'N07BC', name: 'Tratamiento dependencia opioides (metadona, buprenorfina)' }
                            ]
                        },
                        { code: 'N07C', name: 'Antivertiginosos (betahistina)' },
                        { code: 'N07X', name: 'Otros SNC (fampridina, riluzol)' }
                    ]
                }
            ]
        },
        {
            code: 'P', name: 'Antiparasitarios', icon: 'bug',
            subcategories: [
                { code: 'P01', name: 'Antiprotozoarios' },
                { code: 'P02', name: 'Antihelmínticos' },
                { code: 'P03', name: 'Ectoparasiticidas' }
            ]
        },
        {
            code: 'R', name: 'Respiratorio', icon: 'lungs',
            subcategories: [
                {
                    code: 'R01', name: 'Preparados nasales',
                    subcategories: [
                        {
                            code: 'R01A', name: 'Descongestionantes y preparados nasales',
                            subcategories: [
                                { code: 'R01AA', name: 'Simpaticomiméticos solos (oximetazolina, xilometazolina)' },
                                { code: 'R01AB', name: 'Simpaticomiméticos combinados' },
                                { code: 'R01AC', name: 'Antialérgicos (cromoglicato, azelastina)' },
                                { code: 'R01AD', name: 'Corticoides nasales (budesonida, fluticasona, mometasona)' }
                            ]
                        }
                    ]
                },
                {
                    code: 'R02', name: 'Preparados faríngeos',
                    subcategories: [
                        {
                            code: 'R02A', name: 'Preparados faríngeos',
                            subcategories: [
                                { code: 'R02AA', name: 'Antisépticos (clorhexidina, bencidamina)' },
                                { code: 'R02AB', name: 'Antibióticos' }
                            ]
                        }
                    ]
                },
                {
                    code: 'R03', name: 'Antiasmáticos/EPOC',
                    subcategories: [
                        {
                            code: 'R03A', name: 'Adrenérgicos inhalados',
                            subcategories: [
                                { code: 'R03AC', name: 'Beta-2 agonistas selectivos (salbutamol, formoterol, salmeterol)' },
                                { code: 'R03AK', name: 'Combinaciones LABA + corticoide (budesonida/formoterol, fluticasona/salmeterol)' },
                                { code: 'R03AL', name: 'Combinaciones LABA + LAMA (indacaterol/glicopirronio)' }
                            ]
                        },
                        {
                            code: 'R03B', name: 'Otros inhalados',
                            subcategories: [
                                { code: 'R03BA', name: 'Corticoides inhalados (budesonida, fluticasona, beclometasona)' },
                                { code: 'R03BB', name: 'Anticolinérgicos (ipratropio, tiotropio, glicopirronio)' }
                            ]
                        },
                        { code: 'R03C', name: 'Adrenérgicos sistémicos' },
                        { code: 'R03D', name: 'Otros antiasmáticos' }
                    ]
                },
                {
                    code: 'R05', name: 'Antitusivos y mucolíticos',
                    subcategories: [
                        { code: 'R05C', name: 'Expectorantes y mucolíticos' },
                        { code: 'R05D', name: 'Antitusivos' }
                    ]
                },
                {
                    code: 'R06', name: 'Antihistamínicos',
                    subcategories: [
                        {
                            code: 'R06A', name: 'Antihistamínicos sistémicos',
                            subcategories: [
                                { code: 'R06AA', name: '1ª generación sedantes (difenhidramina, dexclorfeniramina)' },
                                { code: 'R06AE', name: '2ª generación no sedantes (cetirizina, loratadina, ebastina, bilastina, desloratadina)' },
                                { code: 'R06AX', name: 'Otros antihistamínicos' }
                            ]
                        }
                    ]
                }
            ]
        },
        {
            code: 'S', name: 'Órganos Sentidos', icon: 'eye',
            subcategories: [
                {
                    code: 'S01', name: 'Oftalmológicos',
                    subcategories: [
                        {
                            code: 'S01A', name: 'Antiinfecciosos oculares',
                            subcategories: [
                                { code: 'S01AA', name: 'Antibióticos (tobramicina, cloranfenicol, eritromicina)' },
                                { code: 'S01AB', name: 'Sulfonamidas' },
                                { code: 'S01AD', name: 'Antivirales (aciclovir, ganciclovir)' },
                                { code: 'S01AX', name: 'Otros antiinfecciosos' }
                            ]
                        },
                        {
                            code: 'S01B', name: 'Antiinflamatorios oculares',
                            subcategories: [
                                { code: 'S01BA', name: 'Corticoides solos (dexametasona, fluorometolona)' },
                                { code: 'S01BC', name: 'AINE oculares (diclofenaco, ketorolaco)' }
                            ]
                        },
                        {
                            code: 'S01E', name: 'Antiglaucomatosos',
                            subcategories: [
                                { code: 'S01EA', name: 'Simpaticomiméticos (brimonidina)' },
                                { code: 'S01EB', name: 'Parasimpaticomiméticos (pilocarpina)' },
                                { code: 'S01EC', name: 'Inhibidores anhidrasa carbónica (dorzolamida, brinzolamida)' },
                                { code: 'S01ED', name: 'Betabloqueantes (timolol)' },
                                { code: 'S01EE', name: 'Análogos prostaglandinas (latanoprost, bimatoprost, travoprost)' }
                            ]
                        },
                        { code: 'S01G', name: 'Descongestivos oculares' },
                        { code: 'S01X', name: 'Otros oftalmológicos' }
                    ]
                },
                {
                    code: 'S02', name: 'Otológicos',
                    subcategories: [
                        { code: 'S02A', name: 'Antiinfecciosos óticos (ciprofloxacino, ofloxacino)' },
                        { code: 'S02B', name: 'Corticoides óticos' },
                        { code: 'S02C', name: 'Corticoides + antiinfecciosos (ciprofloxacino/dexametasona)' },
                        { code: 'S02D', name: 'Otros óticos (anestésicos, cerumenolíticos)' }
                    ]
                },
                {
                    code: 'S03', name: 'Oftalmo-otológicos',
                    subcategories: [
                        { code: 'S03A', name: 'Antiinfecciosos (uso ocular y ótico)' },
                        { code: 'S03B', name: 'Corticoides (uso ocular y ótico)' },
                        { code: 'S03C', name: 'Corticoides + antiinfecciosos combinados' }
                    ]
                }
            ]
        },
        {
            code: 'V', name: 'Varios', icon: 'capsules',
            subcategories: [
                { code: 'V01', name: 'Alérgenos' },
                { code: 'V03', name: 'Otros diversos' },
                { code: 'V04', name: 'Agentes diagnósticos' },
                { code: 'V06', name: 'Nutrientes' }
            ]
        }
    ];

    /**
     * Obtener secciones disponibles de una ficha técnica o un prospecto.
     *
     * `options` acepta la marca de petición SECUNDARIA (`X-MC-Autocomplete`), igual que
     * `getDocSeccion`: el índice del modal es apoyo de navegación, no una búsqueda del usuario, y
     * sin la marca contaría como tal en la analítica.
     *
     * @param {string} nregistro
     * @param {number} tipo - 1=FT, 2=Prospecto
     * @param {object} options
     */
    async getDocSecciones(nregistro, tipo = 1, options = {}) {
        return this._request(`/docSegmentado/secciones/${tipo}?nregistro=${nregistro}`, options);
    }

    /**
     * Contenido de TODAS las secciones de un documento en una petición: sin `seccion`, CIMA
     * devuelve `[{seccion, titulo, contenido, orden}]` completo. Pensado para el prospecto
     * (~84 KB); la ficha técnica entera ronda el MEGA y no se pide así.
     */
    async getDocContenido(nregistro, tipo = 2, options = {}) {
        const data = await this._request(`/docSegmentado/contenido/${tipo}?nregistro=${nregistro}`, options);
        if (typeof data !== 'string') return data;
        try { return JSON.parse(data); } catch { return null; }
    }

    /**
     * Obtener contenido de una sección específica
     * @param {string} nregistro 
     * @param {string} seccion - ej: "4.3", "4.4"
     * @param {number} tipo - 1=FT, 2=Prospecto
     */
    async getDocSeccion(nregistro, seccion, tipo = 1, options = {}) {
        // `options` se aceptó el 17/09 para poder marcar la petición como SECUNDARIA
        // (`X-MC-Autocomplete`) desde quien la use de apoyo: sin esa marca no entra en la caché del
        // cliente y además cuenta como búsqueda en la analítica, que es lo que no es.
        const response = await this._docSeccionCruda(nregistro, seccion, tipo, options);

        // La respuesta se interpreta en `htmlDeSeccion`: array de subsecciones concatenado, objeto
        // con `contenido` o HTML; vacío si CIMA responde `{"error":…}` o un array sin contenido.
        // La criba 4.1 NO lee por aquí: valida la respuesta con `htmlSeccionCriba` (ver allí).
        return CimaAPI.htmlDeSeccion(response);
    }

    /** Respuesta de `docSegmentado/contenido` SIN interpretar (la criba la valida con `htmlSeccionCriba`). */
    _docSeccionCruda(nregistro, seccion, tipo = 1, options = {}) {
        return this._request(`/docSegmentado/contenido/${tipo}?nregistro=${nregistro}&seccion=${seccion}`, options);
    }

    // ============================================
    // CONTRATO DE LECTURA DE LA CRIBA 4.1 (compartido con el auditor)
    // ============================================
    // R3 de la revisión de Codex (22/11/2026). El cliente y `medcheck-audit-ontology.mjs` leían la
    // 4.1 cada uno a su manera: el auditor quitaba las etiquetas con un espacio («cardia ca»), no
    // probaba la ficha del registro original de una importación paralela, contaba un array vacío
    // como texto leído y convertía el `{"error":…}` de CIMA en «ausente», que la reconciliación se
    // saltaba. Resultado: el auditor podía certificar sin haber leído. Estas funciones son puras
    // (no tocan la red: reciben quién lee) y el auditor las carga de ESTE archivo
    // (`scripts/lib/lectura-41.mjs`), así que la lectura no puede volver a divergir sin que los
    // dos lados cambien a la vez. `medcheck-test-contrato-lectura-41.mjs` lo comprueba.

    /**
     * HTML de una sección a partir de la respuesta de `docSegmentado/contenido`: array de
     * `{seccion, titulo, contenido}` (se concatenan TODOS: las subsecciones llevan el contenido
     * real), objeto con `contenido`, o texto. `''` si no hay nada que leer: array vacío, objeto
     * `{"error":"No existen secciones…"}` (importaciones paralelas, fichas sin segmentar) o
     * subsecciones sin contenido.
     */
    static htmlDeSeccion(response) {
        let data = response;
        if (typeof response === 'string') {
            try {
                data = JSON.parse(response);
            } catch (e) {
                // No es JSON: es el HTML de la sección.
                return response;
            }
        }

        // Saltos de línea del contenido. CIMA sirve la ficha como HTML exportado de Word, con el
        // código fuente sangrado («</p>\r\n\r\n    <p …>»): esos saltos son formato del archivo, y
        // en HTML valen un espacio, que es como los pinta la propia CIMA. Hasta el 2026-10-04 se
        // convertían en <br> —2.413 en las 13 pestañas del banco visual— y por eso el CSS acabó
        // ocultando TODOS los <br> de la ficha, también los que sí separan datos («Día 1<br>300 mg»
        // se leía «Día 1300 mg»). Solo un contenido sin ninguna etiqueta, texto plano, conserva
        // sus saltos como <br>.
        const cleanContent = (raw) => {
            if (!raw) return '';
            const salto = /<[a-z][^>]*>/i.test(raw) ? ' ' : '<br>';
            return raw
                .replace(/\\r\\n/g, salto)
                .replace(/\\n/g, salto)
                .replace(/\r\n/g, salto)
                .replace(/\n/g, salto);
        };

        // Si es un array, CONCATENAR el contenido de TODOS los elementos
        // (no solo el primero, ya que las subsecciones contienen el contenido real)
        if (Array.isArray(data) && data.length > 0) {
            return data
                .map(item => {
                    // Añadir título de subsección si existe y hay contenido
                    const title = item.titulo ? `<strong>${item.titulo}</strong><br>` : '';
                    const content = cleanContent(item.contenido || '');
                    // Solo incluir si hay contenido real (más de espacios/tags vacíos)
                    const strippedContent = content.replace(/<[^>]*>/g, '').replace(/&[a-z]+;/gi, '').trim();
                    if (strippedContent.length > 10) {
                        return title + content;
                    }
                    return '';
                })
                .filter(c => c.length > 0)
                // Un solo <br>: tras el bloque anterior deja una línea en blanco antes del título
                // del subapartado. Con dos, ahora que los <br> se ven, eran 59 px de hueco.
                .join('<br>');
        }

        // Si tiene propiedad contenido directamente
        if (data && typeof data === 'object' && data.contenido) {
            return cleanContent(data.contenido);
        }

        return '';
    }

    /**
     * HTML de la sección para la CRIBA, con la respuesta VALIDADA (P1 de la revisión del delta de
     * Codex, 22/11/2026). `htmlDeSeccion` acepta cualquier texto, y con él el auditor certificó
     * «GAPS NUEVOS = 0» leyendo una 4.2 servida con HTTP 200 en lugar de la 4.1, o una página de
     * error. Aquí solo es lectura lo que CIMA identifica como la sección pedida:
     *  - JSON obligatorio: se pide JSON, y CIMA y el Worker lo sirven así (comprobado el 22/11). Un
     *    texto que no lo es —una página de error con 200— no dice de qué sección es.
     *  - Solo cuenta el texto de un apartado cuyo `seccion` es UNA sección bien formada (cadena
     *    `4.1`, `4.1.1`…) y es la pedida o una subsección suya (`4.10` no). Un apartado de otra
     *    sección bien formada se ignora (una 4.2 junto a la 4.1 no es indicación). Un apartado
     *    con texto cuyo `seccion` falta o no tiene esa forma invalida la respuesta: ignorarlo
     *    podría tirar texto de la 4.1, y aceptarlo dio por leída una posología (P1 del segundo y
     *    del tercer delta, 22/11/2026). Si nada declara la pedida, no vale.
     *  - Un `error`, en la respuesta o en CUALQUIER apartado (también en una 4.2), manda sobre el
     *    texto. Solo (`{"error":…}`) es como CIMA dice «no tengo secciones»: `''`, sin texto. Con
     *    texto, o dentro de un apartado, la respuesta no vale: el texto de un error no es la ficha.
     * Una respuesta que no vale lanza `RESPUESTA_INVALIDA`: no se sabe qué dice la ficha, que es lo
     * contrario de «no tiene la indicación».
     */
    static htmlSeccionCriba(response, seccion) {
        const pedida = String(seccion);
        const invalida = (motivo) => {
            const err = new Error(`respuesta no válida al pedir la sección ${pedida}: ${motivo}`);
            err.code = 'RESPUESTA_INVALIDA';
            return err;
        };
        const esObjeto = (item) => !!item && typeof item === 'object' && !Array.isArray(item);
        // Identificador en POSITIVO (P1 del tercer delta, 22/11/2026): una cadena con UN número de
        // sección, `4`, `4.1`, `4.1.1`, y nada más. Los tres repasos anteriores taparon formas
        // concretas —otra sección, `error` con texto, texto sin sección— y quedaba la siguiente:
        // `["4.1.1","4.2"]` o `"4.1.1,4.2"` empezaban por «4.1.». Ahora lo que no tiene esta forma
        // exacta —una lista, un número (4.10 se vuelve «4.1»), espacios, comas, otros dígitos,
        // ceros a la izquierda (`04.1` se ignoraría como otra sección)— no identifica una sección:
        // con texto, la respuesta no vale.
        const SECCION_CANONICA = /^(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))*$/;
        const declarada = (item) => esObjeto(item) && typeof item.seccion === 'string' && SECCION_CANONICA.test(item.seccion);
        const esDeLaSeccion = (item) => declarada(item)
            && (item.seccion === pedida || item.seccion.startsWith(`${pedida}.`));
        const conTexto = (item) => CimaAPI.textoFT(esObjeto(item) ? (item.contenido ?? '') : (item ?? '')).trim() !== '';
        const conError = (item) => esObjeto(item) && 'error' in item;
        // El texto de la sección es una cadena. Un número, una lista o un objeto reventaban al dar
        // formato y salían inconclusos con el motivo «red», que no es lo que pasó.
        const textoNoCadena = (item) => item.contenido != null && typeof item.contenido !== 'string';
        let data = response;
        if (typeof data === 'string') {
            try {
                data = JSON.parse(data);
            } catch (e) {
                throw invalida('no es JSON (¿una página de error?)');
            }
        }
        if (Array.isArray(data)) {
            if (data.some(conError)) throw invalida('un apartado trae un error');
            if (data.some(item => conTexto(item) && !declarada(item))) {
                throw invalida('un apartado con texto no identifica una única sección');
            }
            const validos = data.filter(esDeLaSeccion);
            if (validos.some(textoNoCadena)) throw invalida('el texto de un apartado no es una cadena');
            if (data.length && !validos.length) {
                throw invalida(`trae la sección ${[...new Set(data.map(item => item?.seccion))].join(', ')}`);
            }
            return CimaAPI.htmlDeSeccion(validos);
        }
        if (esObjeto(data)) {
            if (conError(data)) {
                if (conTexto(data)) throw invalida('trae un error junto al texto');
                return '';
            }
            if ('contenido' in data) {
                if (!declarada(data)) {
                    if (conTexto(data)) throw invalida('el texto no identifica una única sección');
                    return '';
                }
                if (!esDeLaSeccion(data)) throw invalida(`trae la sección ${data.seccion}`);
                if (textoNoCadena(data)) throw invalida('el texto no es una cadena');
                return CimaAPI.htmlDeSeccion(data);
            }
        }
        throw invalida('forma desconocida');
    }

    /** Texto de la criba: el de pantalla (`textoFT`), en minúsculas, sin tildes y con espacios simples. */
    static normalizarTextoCriba(value) {
        return CimaAPI.textoFT(value)
            .toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * ¿Aparece `term` en `text` (los dos ya normalizados) al INICIO de una palabra?
     * Antes se usaba includes() puro y un token corto como "recto" casaba dentro de
     * "directo", o "renal" dentro de "suprarrenal". Exigir frontera SOLO al inicio mata
     * esos falsos positivos pero conserva la morfología española (renal→renales,
     * mama→mamario) y las frases ("carcinoma de celulas renales").
     */
    static terminoEnTextoCriba(text, term) {
        if (!term) return false;
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^a-z0-9])${escaped}`).test(text);
    }

    /**
     * ¿Casa un texto ya normalizado con un filtro de sección? `filtro` trae `includeAny` (o
     * `terms`), `includeAll` y `excludeAny` en bruto: se normalizan aquí, con la misma función que
     * el texto. Sin ningún término de inclusión no casa nada.
     */
    static casaFiltroSeccion(texto, filtro = {}) {
        const lista = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).filter(Boolean).map(t => CimaAPI.normalizarTextoCriba(t));
        const includeAny = lista(filtro.includeAny || filtro.terms);
        const includeAll = lista(filtro.includeAll);
        const excludeAny = lista(filtro.excludeAny);
        const has = (term) => CimaAPI.terminoEnTextoCriba(texto, term);
        if (includeAll.length > 0 && !includeAll.every(has)) return false;
        if (includeAny.length > 0 && !includeAny.some(has)) return false;
        if (excludeAny.length > 0 && excludeAny.some(has)) return false;
        return includeAny.length > 0 || includeAll.length > 0;
    }

    /**
     * ¿Pasa este medicamento por la criba? Sin `atcScope`, todos. Con él, solo los que tienen
     * algún ATC que empiece por uno de esos prefijos; el resto de la entrada entra sin leer su
     * ficha, como en una entrada sin filtro.
     *
     * `atcScope` existe para lo que depende de la PRESENTACIÓN dentro de una entrada que por lo
     * demás no necesita criba (R1, 22/11/2026): de las 23 presentaciones comercializadas de
     * levonorgestrel/etinilestradiol (G03AA07) solo Microgynon tiene la endometriosis en su 4.1,
     * y de las 15 de progesterona solo 4 tienen la menopausia. Meter el ATC entero repetiría el
     * error por presentación; filtrar la entrada entera leería cientos de fichas sin necesidad.
     */
    static enAlcanceCriba(med, atcScope) {
        const prefijos = (Array.isArray(atcScope) ? atcScope : (atcScope ? [atcScope] : []))
            .map(p => String(p).toUpperCase()).filter(Boolean);
        if (!prefijos.length) return true;
        const codigos = (Array.isArray(med?.atcs) ? med.atcs : [])
            .map(a => String(a?.codigo || '').toUpperCase()).filter(Boolean);
        return codigos.some(c => prefijos.some(p => c.startsWith(p)));
    }

    /**
     * Lee la sección de un medicamento para la criba, con el contrato que comparten cliente y
     * auditor. `leer(nregistro)` devuelve la respuesta de `docSegmentado/contenido` SIN
     * interpretar (JSON ya analizado o texto) o lanza; aquí se valida con `htmlSeccionCriba`.
     *
     * Orden: la ficha propia y, si no da texto, la del registro original de una importación
     * paralela (`_registrosOriginalesDeImportacion`). Un 204 (`NO_CONTENT`) es «aquí no hay
     * texto» y se sigue probando; un fallo de red o una respuesta no válida también se sigue
     * probando, pero se recuerda.
     *
     * Devuelve uno de tres estados, y NINGUNO de los dos últimos significa «no tiene la indicación»:
     *  - `texto`: `{ texto (normalizado), plano (textoFT), fuente: 'propia'|'original', registro }`.
     *  - `sin-texto`: CIMA respondió y no hay texto segmentado que leer, ni propio ni del original.
     *  - `error`: alguna lectura falló y ninguna dio texto: no se sabe qué dice. `motivo` es
     *    `tiempo`, `respuesta` (otra sección, una página de error) o `red`.
     * Una cancelación deliberada (`AbortError`) no es un estado: se propaga.
     */
    static async leerSeccionCriba(nregistro, leer, seccion = '4.1') {
        const intentos = [String(nregistro), ...CimaAPI._registrosOriginalesDeImportacion(nregistro)];
        let fallo = null;
        for (let i = 0; i < intentos.length; i++) {
            let html;
            try {
                html = CimaAPI.htmlSeccionCriba(await leer(intentos[i]), seccion);
            } catch (error) {
                if (error?.name === 'AbortError') throw error;
                if (error?.code !== 'NO_CONTENT') fallo = fallo || error;
                continue;
            }
            const plano = CimaAPI.textoFT(html);
            if (plano) {
                return {
                    estado: 'texto',
                    texto: CimaAPI.normalizarTextoCriba(html),
                    plano,
                    fuente: i === 0 ? 'propia' : 'original',
                    registro: intentos[i],
                };
            }
        }
        if (fallo) {
            const motivo = fallo.code === 'TIMEOUT' ? 'tiempo' : fallo.code === 'RESPUESTA_INVALIDA' ? 'respuesta' : 'red';
            return { estado: 'error', motivo, error: fallo };
        }
        return { estado: 'sin-texto', motivo: 'sin-texto' };
    }

    // Regex para detectar menciones de QT en texto de ficha técnica
    static QT_DETECTION_REGEX = /intervalo\s+QT|prolongaci[oó]n\s+(?:del\s+)?(?:intervalo\s+)?QT|QTc?\s+prolong|torsade(?:s\s+de\s+pointes)?|torsad[ae]s?|arritmia[s]?\s+ventricular|fibrilaci[oó]n\s+ventricular.*(?:medicamento|f[aá]rmaco)|muerte\s+s[uú]bita.*(?:medicamento|f[aá]rmaco)/gi;

    /**
     * TEXTO PLANO DE UNA SECCIÓN DE CIMA, PARA BUSCAR EN ÉL. Corregido el 03/10/2026.
     *
     * `docSegmentado` manda los acentos como entidades numéricas (`n&#225;useas`,
     * `int&#233;rvalo`), y quitar las etiquetas NO las decodifica. Tres búsquedas se hacían sobre
     * ese texto crudo y fallaban en silencio, siempre hacia el lado malo (decir «no aparece»):
     * el síntoma en la 4.8 («náuseas» no se encontraba en 16 de 18 fichas aunque se escribiera
     * con tilde), las interacciones de la 4.5 y la pestaña QT (ALFUZOSINA STADA advierte del
     * «intérvalo QTc» y no tenía pestaña). Es el mismo defecto que el 22/09 dejó 32 keywords de
     * contexto sin casar: cualquier búsqueda nueva sobre texto de CIMA pasa por aquí.
     *
     * Devuelve texto DECODIFICADO, que puede contener `< > &`: si un trozo se pinta como HTML hay
     * que escaparlo antes (`escaparHtml`).
     */
    static textoFT(html) {
        const desde = (cp) => { try { return String.fromCodePoint(cp); } catch { return ' '; } };
        const tabla = CimaAPI.ENTIDADES_HTML;
        return String(html || '')
            .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
            // BLOQUES = separador; etiquetas EN LÍNEA = nada. CIMA parte palabras entre <span>:
            // ENALAPRIL CINFA 20 mg (63355) escribe `trombocitopeni</span><span>a`, que se ve
            // «trombocitopenia» y con un espacio por etiqueta no casaba (hallazgo de Codex,
            // 03/10/2026). Se lee lo que se ve en pantalla.
            .replace(/<\/?(p|div|br|li|ul|ol|tr|td|th|table|tbody|thead|h[1-6]|section|article|blockquote|dd|dt|dl)\b[^>]*>/gi, ' ')
            .replace(/<[^>]*>/g, '')
            .replace(/\r\n|\n/g, ' ')
            .replace(/&#x([0-9a-f]+);/gi, (_, h) => desde(parseInt(h, 16)))
            .replace(/&#(\d+);/g, (_, d) => desde(parseInt(d, 10)))
            // ENTIDADES NOMBRADAS (22/11/2026, R4 de la revisión de Codex): antes solo seis, y
            // `migra&ntilde;a` no casaba con «migraña». Tabla fija (`ENTIDADES_HTML`), así que
            // da lo mismo con DOM que sin él. Los nombres distinguen mayúsculas (`&Ntilde;` no
            // es `&ntilde;`); solo las seis de siempre se aceptan también en mayúsculas, como
            // antes. Una entidad que no está en la tabla se queda escrita tal cual.
            .replace(/&([a-z][a-z0-9]{1,31});/gi, (m, n) => (Object.prototype.hasOwnProperty.call(tabla, n)
                ? tabla[n]
                : (/^(nbsp|amp|lt|gt|quot|apos)$/i.test(n) ? tabla[n.toLowerCase()] : m)))
            // Lo invisible parte una palabra sin que se vea, igual que los <span>: guion blando
            // (`&shy;`) y espacios de anchura cero.
            .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
            // NFC: una tilde ya descompuesta (`na\u0301useas`) se compone, y `plegar` puede
            // quitarla sin cambiar la longitud.
            .normalize('NFC')
            .replace(/[\s\u00a0]+/g, ' ')
            .trim();
    }

    /**
     * Entidades HTML nombradas que decodifica `textoFT`: todo Latin-1 (tildes, ñ, ü, ç, ordinales,
     * comillas latinas, micro, más-menos, grado…), las letras griegas (alfa-bloqueante, beta-2) y
     * la tipografía de una ficha exportada de Word (rayas, comillas curvas, puntos suspensivos,
     * menor o igual). Se construye por punto de código, sin caracteres literales en el fuente.
     */
    static ENTIDADES_HTML = (() => {
        const c = (cp) => String.fromCodePoint(cp);
        const t = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
        // Latin-1, U+00A0…U+00FF, en orden de punto de código.
        ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn '
            + 'sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave '
            + 'Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml '
            + 'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN '
            + 'szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute '
            + 'icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml '
            + 'yacute thorn yuml').split(' ').forEach((n, i) => { t[n] = c(0xa0 + i); });
        t.nbsp = ' ';
        t.shy = '';
        // Griego: Alpha…Omega (U+0391…, sin sigma final) y alpha…omega (U+03B1…U+03C9).
        'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega'
            .split(' ').forEach((n, i) => {
                t[n] = c(0x3b1 + i);
                if (n !== 'sigmaf') t[n.charAt(0).toUpperCase() + n.slice(1)] = c(0x391 + i);
            });
        const sueltas = {
            OElig: 0x152, oelig: 0x153, Scaron: 0x160, scaron: 0x161, Yuml: 0x178, fnof: 0x192, circ: 0x2c6, tilde: 0x2dc,
            thetasym: 0x3d1, upsih: 0x3d2, piv: 0x3d6, ensp: 0x20, emsp: 0x20, thinsp: 0x20,
            ndash: 0x2013, mdash: 0x2014, lsquo: 0x2018, rsquo: 0x2019, sbquo: 0x201a, ldquo: 0x201c, rdquo: 0x201d,
            bdquo: 0x201e, dagger: 0x2020, Dagger: 0x2021, bull: 0x2022, hellip: 0x2026, permil: 0x2030, prime: 0x2032,
            Prime: 0x2033, lsaquo: 0x2039, rsaquo: 0x203a, oline: 0x203e, frasl: 0x2044, euro: 0x20ac, trade: 0x2122,
            larr: 0x2190, uarr: 0x2191, rarr: 0x2192, darr: 0x2193, harr: 0x2194, minus: 0x2212, lowast: 0x2217,
            radic: 0x221a, prop: 0x221d, infin: 0x221e, asymp: 0x2248, ne: 0x2260, equiv: 0x2261, le: 0x2264, ge: 0x2265,
            sdot: 0x22c5, loz: 0x25ca,
        };
        for (const [n, cp] of Object.entries(sueltas)) t[n] = c(cp);
        // Invisibles: no separan nada en pantalla.
        for (const n of ['zwnj', 'zwj', 'lrm', 'rlm']) t[n] = '';
        return Object.freeze(t);
    })();

    /**
     * Minúsculas y sin tildes, CARÁCTER A CARÁCTER Y SIN CAMBIAR LA LONGITUD: así una posición
     * encontrada en el texto plegado vale en el original y el extracto se corta del texto tal
     * como lo escribe la ficha. «náuseas», «nauseas» y «NÁUSEAS» casan entre sí, y también la
     * errata «intérvalo» con «intervalo».
     *
     * LA Ñ NO SE PLIEGA: no es una tilde. «uñas» no es «unas», ni «año» es «ano». Que el usuario
     * escriba sin ñ lo resuelve `patronTermino` con `origen: 'usuario'`, no el plegado.
     * Espera texto en NFC (lo da `textoFT`).
     */
    static plegar(texto) {
        return String(texto || '').replace(/[\s\S]/g, (c) => {
            if (c === 'ñ' || c === 'Ñ') return 'ñ';
            const p = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            return p.length === 1 ? p : c.toLowerCase().length === 1 ? c.toLowerCase() : c;
        });
    }

    /**
     * EL ÚNICO CONSTRUCTOR de patrones para buscar LENGUAJE en texto plegado. Devuelve una RegExp
     * (indicadores `gu`) que se aplica sobre `plegar(textoFT(...))`.
     *
     * - `modo: 'palabra'` (por defecto) exige frontera a los dos lados; `'prefijo'` solo delante
     *   (morfología: «renal» → «renales»). Fronteras Unicode (`\p{L}\p{N}\p{M}`), nunca `\b`, que
     *   en JS solo entiende ASCII.
     * - `origen: 'lista'` (términos nuestros o de CIMA): la ñ es estricta. `'usuario'`: si lo que
     *   escribió no lleva ñ, cada n admite también ñ («estrenimiento» → «estreñimiento»).
     *
     * Mayúsculas y tildes no cuentan nunca en ninguno de los dos modos.
     */
    static patronTermino(termino, { modo = 'palabra', origen = 'lista' } = {}) {
        let t = CimaAPI.plegar(String(termino || '').normalize('NFC').trim()).replace(/\s+/g, ' ');
        t = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
        if (origen === 'usuario' && !t.includes('ñ')) t = t.replace(/n/g, '[nñ]');
        const antes = '(?<![\\p{L}\\p{N}\\p{M}])';
        const despues = modo === 'palabra' ? '(?![\\p{L}\\p{N}\\p{M}])' : '';
        return new RegExp(`${antes}${t}${despues}`, 'gu');
    }

    static escaparHtml(texto) {
        return String(texto || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // Regex para detectar menciones de ECG/electrocardiograma en ficha técnica
    static ECG_DETECTION_REGEX = /\bECG\b|\bEKG\b|electrocardiograma|electrocardiograf[íi]a|electrocardiogr[áa]fico/gi;

    /** Pasajes de una sección de CIMA, delimitados solo por su tipografía documental. */
    _contextSectionPassages(raw, mapping, section) {
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!Array.isArray(data) || !data.length) {
            return { section, status: 'unknown', message: 'Sección no disponible — revisar la ficha completa', groups: [], displayOrder: [] };
        }
        const block = new Set(['p', 'li', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'dt', 'dd']);
        const spaces = new Set([...block, 'div', 'td', 'th', 'tr', 'br']);
        const allowed = new Set([...block, 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'br', 'ul', 'ol', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col']);
        const skip = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'head']);
        const tidy = s => String(s || '').replace(/\s+/g, ' ').trim();
        const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const escape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
        const tag = n => n.nodeType === 1 ? n.tagName.toLowerCase() : '';
        const marked = n => ['strong', 'b', 'u', 'em', 'i'].includes(tag(n))
            || /font-weight\s*:\s*(bold|[6-9]00)|text-decoration\s*:\s*underline|font-style\s*:\s*italic/i.test(n.getAttribute?.('style') || '');
        const text = n => {
            if (n.nodeType === 3) return n.nodeValue;
            if (skip.has(tag(n))) return '';
            const value = Array.from(n.childNodes || [], text).join('');
            return spaces.has(tag(n)) ? ` ${value} ` : value;
        };
        const safe = n => {
            if (n.nodeType === 3) return escape(n.nodeValue);
            const name = tag(n);
            if (skip.has(name)) return '';
            const content = Array.from(n.childNodes || [], safe).join('');
            if (!allowed.has(name)) return content;
            const attrs = ['colspan', 'rowspan', 'start', 'scope']
                .map(key => [key, n.getAttribute(key)])
                .filter(([, value]) => value && /^[\w-]{1,16}$/.test(value))
                .map(([key, value]) => ` ${key}="${escape(value)}"`).join('');
            return `<${name}${attrs}>${name === 'br' || name === 'col' ? '' : content + `</${name}>`}`;
        };
        const isHeading = n => {
            if (/^h[1-6]$/.test(tag(n))) return true;
            if (!['p', 'li'].includes(tag(n))) return false;
            const marks = [];
            const visit = (node, active = false) => {
                if (node.nodeType === 3) {
                    for (const c of node.nodeValue) if (/[\p{L}\p{N}]/u.test(c)) marks.push(active);
                    return;
                }
                for (const child of node.childNodes || []) visit(child, active || marked(node));
            };
            visit(n);
            return marks.length > 0 && marks.every(Boolean);
        };
        const frenchParts = n => {
            if (!['p', 'li'].includes(tag(n))) return [n];
            const children = Array.from(n.childNodes);
            const start = children.findIndex(child => tidy(text(child)));
            if (start < 0 || children[start].nodeType !== 1 || !marked(children[start])) return [n];
            const label = tidy(text(children[start]));
            if (label.length < 4 || label.length > 70 || !label.endsWith(':')) return [n];
            const rest = children.slice(start + 1);
            const firstBody = rest.find(child => tidy(text(child)));
            if (!firstBody || (firstBody.nodeType === 1 && marked(firstBody))) return [n];
            const heading = n.ownerDocument.createElement('p');
            heading.appendChild(children[start].cloneNode(true));
            const body = n.ownerDocument.createElement(tag(n));
            for (const child of rest) body.appendChild(child.cloneNode(true));
            return [heading, body];
        };
        const units = n => {
            if (n.nodeType === 3) {
                if (!tidy(n.nodeValue)) return [];
                const p = n.ownerDocument.createElement('p'); p.textContent = n.nodeValue; return [p];
            }
            if (skip.has(tag(n))) return [];
            if (block.has(tag(n))) return tidy(text(n)) ? [n] : [];
            return Array.from(n.childNodes || []).flatMap(units);
        };
        const termsIn = (value, terms) => terms.filter(term => fold(value).includes(fold(term)));
        // Frase de aterrizaje para el `:~:text=` del navegador: el primer bloque con cuerpo
        // suficiente QUE CONTIENE LA MENCIÓN; si ninguno lo tiene (la coincidencia está solo en
        // el rótulo, o el párrafo es demasiado corto), el primer bloque del grupo, como antes.
        //
        // Corregido el 02/10/2026 con TRANGOREX 200 mg y >65: el enlace resaltaba «La acción
        // farmacológica… intervalo QT», el párrafo ANTERIOR a «En pacientes de edad avanzada…»,
        // y en la 4.2, cuyo pasaje es la posología entera, aterrizaba lejísimos de «pacientes
        // ancianos». Señalar el grupo no basta cuando el grupo ocupa media pantalla.
        //
        // Y se quita el guion o viñeta inicial: CIMA lo separa del texto con espacios duros
        // (13 en esa misma 4.2) y con ellos el navegador no encuentra la frase y se queda en el
        // apartado. Verificado en Chrome por CDP contra la ficha real.
        //
        // LO QUE AQUÍ NO SE PUEDE COMPROBAR, y conviene no dar por hecho: la comparativa
        // verificaba que la frase fuera ÚNICA en la ficha entera. La app solo descarga los
        // apartados que necesita, así que esa comprobación no existe en producción. El peor
        // caso es aterrizar en otra aparición de la misma frase dentro de la misma ficha; el
        // `#seccion` del enlace sigue llevando al apartado correcto.
        const phrase = (nodes, terms = [], bodyNodes = nodes) => {
            const candidate = node => {
                const value = tidy(text(node)).replace(/^[-–—•·*]+\s*/, '');
                if (/[<>&]/.test(value) || value.split(' ').length < 8) return null;
                return value.split(' ').slice(0, 18).join(' ').replace(/[.,;:]+$/, '');
            };
            for (const node of bodyNodes) {
                if (!termsIn(tidy(text(node)), terms).length) continue;
                const value = candidate(node);
                if (value) return value;
            }
            for (const node of nodes) {
                const value = candidate(node);
                if (value) return value;
            }
            return null;
        };
        const groups = [];
        for (const item of data) {
            const identity = String(item.seccion || section);
            const provenance = { section: identity, sectionTitle: String(item.titulo || '') };
            let group = { ...provenance, title: provenance.sectionTitle,
                titleKind: identity.split('.').length > 2 ? 'subsección CIMA' : 'sección CIMA',
                headingSearchable: identity.split('.').length > 2, nodes: [], ordinal: groups.length };
            const doc = new DOMParser().parseFromString(`<div>${item.contenido || ''}</div>`, 'text/html');
            for (const source of units(doc.body.firstElementChild)) {
                const parts = frenchParts(source);
                for (let i = 0; i < parts.length; i++) {
                    const node = parts[i];
                    if (isHeading(node)) {
                        if (group.nodes.length) groups.push(group);
                        group = { ...provenance, title: tidy(text(node)),
                            titleKind: parts.length === 2 && i === 0 ? 'rótulo francés' : 'rótulo tipográfico',
                            headingSearchable: true, nodes: [node], ordinal: groups.length };
                    } else group.nodes.push(node);
                }
            }
            if (group.nodes.length) groups.push(group);
            else if (identity.split('.').length > 2 && provenance.sectionTitle) groups.push({ ...group, metadataOnly: true });
        }
        const hits = (g, terms) => {
            let titleHits = g.headingSearchable ? termsIn(g.title, terms) : [];
            if (g.section.split('.').length > 2) titleHits = [...new Set([...titleHits, ...termsIn(g.sectionTitle, terms)])];
            const bodyNodes = ['rótulo tipográfico', 'rótulo francés'].includes(g.titleKind) ? g.nodes.slice(1) : g.nodes;
            const bodyHits = termsIn(bodyNodes.map(n => tidy(text(n))).join(' '), terms);
            return { titleHits, bodyHits };
        };
        const primary = [...mapping.keywords, ...(mapping.soloEn?.[section] || [])];
        const level = groups.some(g => { const h = hits(g, primary); return h.titleHits.length || h.bodyHits.length; })
            ? 'palabras del contexto' : 'indicios';
        const chosen = level === 'palabras del contexto' ? primary : (mapping.indicios || []);
        const selected = groups.flatMap(g => {
            const { titleHits, bodyHits } = hits(g, chosen);
            if (!titleHits.length && !bodyHits.length) return [];
            const { nodes, headingSearchable, ...meta } = g;
            return [{ ...meta, titleHits, bodyHits, level,
                matchLocation: titleHits.length ? (bodyHits.length ? 'rótulo y texto' : 'rótulo') : 'texto',
                text: tidy(nodes.map(n => text(n)).join(' ')), html: nodes.map(safe).join(''),
                linkPhrase: phrase(nodes, bodyHits,
                    ['rótulo tipográfico', 'rótulo francés'].includes(meta.titleKind) ? nodes.slice(1) : nodes) }];
        });
        const displayOrder = [...selected].sort((a, b) => Number(!!b.titleHits.length) - Number(!!a.titleHits.length) || a.ordinal - b.ordinal).map(g => g.ordinal);
        // El título del apartado TAL COMO LO ESCRIBE CIMA («Advertencias y precauciones especiales
        // de empleo»), para que el enlace de cabecera pueda señalar el epígrafe con `:~:text=`.
        const sectionTitle = String(data.find(item => String(item.seccion) === section)?.titulo || '');
        return { section, sectionTitle, status: 'review', message: selected.length ? 'Coincidencias textuales — revisar la fuente' : 'No se localizó una mención literal — revisar el apartado completo', groups: selected, displayOrder };
    }

    /**
     * Análisis de seguridad: busca menciones en secciones clave
     * @param {string} nregistro
     * @param {Object} patientContext - Contexto del paciente
     *
     * MODIFICADO: Ahora siempre muestra las secciones clave (4.4, 4.6, 4.7)
     * independientemente del contexto activo
     *
     * @param {Object} [opciones]
     * @param {boolean} [opciones.soloContextos] - no pide las tres secciones clave. Lo usan los
     *   atajos de la pestaña Seguridad (15/11/2026): la ficha ya las tiene pintadas, y pedirlas
     *   otra vez las contaría dos veces en la analítica (las peticiones registradas no usan caché).
     * @param {Object} [opciones.peticion] - opciones de `_request` para los apartados del
     *   contexto. El atajo manda aquí su `X-MC-Context`: desde que no hay contexto global, es la
     *   única petición que sabe a qué contexto pertenece.
     */
    async analyzeSafety(nregistro, patientContext, opciones = {}) {
        const peticion = opciones.peticion || {};
        const results = {
            nregistro,
            checks: []
        };

        // Secciones clave que SIEMPRE se deben mostrar
        const coreSections = [
            { section: '4.4', label: 'Advertencias y precauciones especiales', icon: 'exclamation-triangle' },
            { section: '4.6', label: 'Fertilidad, embarazo y lactancia', icon: 'baby' },
            { section: '4.7', label: 'Efectos sobre conducción y maquinaria', icon: 'car' }
        ];

        // Mapeo de contexto a secciones y palabras clave para énfasis
        // MEJORADO 2026-04-01: keywords expandidos por contexto clínico
        //
        // DOS NIVELES, DESDE EL 22/09/2026, Y NO SE HA QUITADO NINGUNA PALABRA: se han repartido.
        //
        //   `keywords` — las que NOMBRAN el contexto: «lactancia», «insuficiencia renal»,
        //                «conducir». Si una de estas aparece, el apartado habla del tema.
        //   `indicios` — las que solo lo SUGIEREN: «neonato», «creatinina», «somnolencia».
        //                Aparecen a menudo hablando de otra cosa.
        //
        // Hace falta porque desde hoy, dentro de un mismo nivel, gana la mención MÁS TEMPRANA
        // del apartado (antes ganaba la primera de esta lista, y el orden en que alguien la
        // escribió decidía lo que leía el médico). Sin separar los niveles, «recién nacido»
        // —que en la 4.6 de enalapril está en pleno párrafo de EMBARAZO, hablando de
        // oligohidramnios— ganaría a «lactancia», y el check de Lactancia volvería a enseñar
        // texto de embarazo: exactamente el defecto que corrigieron 2fcfea4 y a2ad8f7. Medido
        // con las dos versiones en paralelo contra CIMA antes de tocarlo.
        //
        // Los indicios NO se descartan: se consultan cuando ninguna palabra del primer nivel
        // aparece. Un apartado que solo dice «vigilar transaminasas» sigue contando como
        // mención hepática. Espejo, no juez: no se decide que no hay nada, se ordena por
        // cuál es más probable que sea el tema y no un detalle de otro.
        const contextMapping = {
            pregnancy: {
                section: '4.6',
                label: 'Embarazo',
                keywords: ['embarazo', 'gestación', 'gestacion', 'embarazada',
                    'primer trimestre', 'tercer trimestre'],
                indicios: ['teratógeno', 'teratogeno', 'malformacion', 'malformación',
                    'feto', 'fetal', 'potencial fértil', 'potencial fertil',
                    'mujer en edad fértil', 'mujer en edad fertil', 'anticoncepción',
                    'anticoncepcion', 'categoría d', 'categoría x', 'categoria d',
                    'categoria x', 'prenatal']
            },
            lactation: {
                section: '4.6',
                label: 'Lactancia',
                keywords: ['lactancia', 'lactante', 'leche materna', 'amamant',
                    'periodo de lactancia', 'excreta en leche', 'secreta en leche',
                    'pasa a la leche'],
                indicios: ['neonato', 'recién nacido', 'recien nacido']
            },
            elderly: {
                section: '4.4',
                label: 'Edad avanzada',
                keywords: ['anciano', 'edad avanzada', 'pacientes de edad', 'mayores de 65',
                    'poblacion de edad avanzada', 'población de edad avanzada',
                    'pacientes geriátricos', 'pacientes geriatricos', 'tercera edad',
                    'personas mayores'],
                indicios: ['deterioro cognitivo', 'caídas', 'caidas', 'fragilidad',
                    'polifarmacia']
            },
            hepatic: {
                section: '4.4',
                // La 4.3, por lo mismo que en renal (COLA 58, 25/12/2026): en 13 de los 150
                // principios activos más frecuentes la contraindicación solo está ahí (metformina,
                // simvastatina, clopidogrel…). «hepat» cubre también hepatitis y hepatocelular. La
                // obstrucción biliar (olmesartán) queda fuera: no es insuficiencia hepática.
                sections: ['4.2', '4.3', '4.4'],
                label: 'Insuficiencia hepática',
                soloEn: { '4.3': ['hepat', 'hígado'] },
                keywords: ['insuficiencia hepática', 'insuficiencia hepatica', 'hepatopatía',
                    'hepatopatia', 'cirrosis', 'hepático', 'hepatico', 'hepática', 'función hepática',
                    'funcion hepatica', 'hepatotóxico', 'hepatotoxico', 'hepatotoxicidad',
                    'child-pugh', 'child pugh', 'metabolismo hepático', 'metabolismo hepatico',
                    'daño hepático', 'dano hepatico'],
                indicios: ['transaminasas', 'alt ', 'ast ', 'ictericia', 'bilirrubina']
            },
            renal: {
                section: '4.4',
                // La 4.3 entra el 25/12/2026 con el «sí» de Ernesto (COLA 29): en 10 de los 150
                // principios activos más frecuentes la contraindicación renal solo está ahí
                // (celecoxib, ropinirol, torasemida…) y el atajo la callaba.
                sections: ['4.2', '4.3', '4.4'],
                label: 'Insuficiencia renal',
                // La 4.3 es corta y habla con otras palabras: «anuria con fallo renal»
                // (torasemida), «deterioro hepático o renal grave» (mesalazina). El espacio de
                // « renal» deja fuera «adrenal» y «suprarrenal» (levotiroxina).
                soloEn: { '4.3': [' renal', 'anuri', 'creatinina', 'filtración glomerular', 'filtrado glomerular'] },
                keywords: ['insuficiencia renal', 'función renal', 'funcion renal',
                    'nefrotóxi', 'nefrotoxi', 'hemodiálisis', 'hemodialisis', 'diálisis',
                    'dialisis', 'estadio renal', 'ajuste renal', 'deterioro renal',
                    'daño renal', 'dano renal'],
                indicios: ['aclaramiento', 'filtrado glomerular', 'ClCr', 'creatinina',
                    'cockcroft', 'ckd-epi', 'tfge', 'tfg', 'clearance',
                    'depuración de creatinina', 'depuracion de creatinina']
            },
            // DISFAGIA / SONDA, desde el 2026-10-04. No es una población de la ficha sino una
            // pregunta práctica de consulta y residencia: ¿cómo puede tomar esto quien no traga
            // bien o lleva sonda? Por eso lee tres apartados: el 3 (forma farmacéutica, donde la
            // plantilla QRD pone la ranura y si divide en dosis iguales), la 4.2 (forma de
            // administración) y la 6.6 (preparación y otras manipulaciones). Espejo: enseña lo
            // que dice cada uno; si no dice nada, NO significa que se pueda triturar.
            //
            // Las palabras se buscan como SUBCADENA del texto sin tildes, así que cada una está
            // elegida para no casar con lo que no es: nada de «partir» a secas («a partir de»),
            // ni «enteral» («parenteral»), ni «entero» («enterocolitis»), ni «dosis iguales»
            // suelto («dividir la dosis diaria en dos dosis iguales» es posología).
            dysphagia: {
                section: '4.2',
                sections: ['3', '4.2', '6.6'],
                label: 'Disfagia / sonda',
                keywords: ['disfagia', 'dificultad para tragar', 'dificultades para tragar',
                    'dificultad para deglutir', 'problemas para tragar', 'problemas de deglucion',
                    'pueden tragar', 'puedan tragar', 'capaces de tragar', 'sonda', 'gastrostomia',
                    'nasogastric', 'nutricion enteral', 'via enteral', 'triturar', 'triturad',
                    'machac', 'masticar', 'masticad', 'sin masticar', 'partirse',
                    'partir el comprimido', 'partir los comprimidos', 'ranura',
                    'dividir en dosis iguales', 'dividirse en dosis iguales', 'mitades iguales',
                    'partes iguales', 'abrir la capsula', 'abrir las capsulas', 'abrirse la capsula',
                    'abrirse las capsulas', 'contenido de la capsula', 'contenido de las capsulas',
                    'espolvore', 'dispersar', 'disolver', 'tragarse entero', 'tragarse enteros',
                    'tragarse enteras', 'tragar entero', 'tragarlos enteros', 'ingerirse entero',
                    'ingerirse enteros'],
                indicios: ['tragar', 'deglu', 'masticable', 'bucodispersable', 'dispersable',
                    'efervescente', 'liberacion prolongada', 'liberacion modificada',
                    'gastrorresistente', 'recubrimiento enterico']
            },
            driving: {
                section: '4.7',
                label: 'Conducción',
                keywords: ['conducción', 'conduccion', 'maquinaria', 'conducir',
                    'capacidad para conducir'],
                indicios: ['somnolencia', 'mareo', 'vértigo', 'vertigo',
                    'capacidad de reacción', 'capacidad de reaccion',
                    'sedación', 'sedacion', 'visión borrosa', 'vision borrosa']
            }
        };

        // 1. SIEMPRE cargar las 3 secciones clave para mostrar información
        //
        // EN PARALELO desde el 2026-10-05. Estaban en un `for...await`, así que la 4.6 no se pedía
        // hasta que había llegado la 4.4: tres viajes de red encadenados para tres apartados que no
        // dependen entre sí. Medido ese día, 614 ms en serie contra 73 ms a la vez, ocho veces menos,
        // y la ficha no se pinta hasta que terminan (`openMedDetails` las espera en su `Promise.all`).
        //
        // `allSettled` y no `all`: una sección que CIMA no sirve no puede tumbar a las otras dos,
        // que es justo lo que hacía el `try` por iteración. El orden de los checks lo fija el
        // recorrido de `coreSections`, no el de llegada: la ficha se lee igual que antes.
        const coreContents = opciones.soloContextos ? [] : await Promise.allSettled(
            coreSections.map(cs => this.getDocSeccion(nregistro, cs.section))
        );
        coreSections.forEach((coreSection, i) => {
            const respuesta = coreContents[i];
            if (!respuesta) return; // `soloContextos`: no se pidió
            if (respuesta.status === 'rejected') {
                // Si falla, no añadir (sección no disponible)
                console.warn(`Sección ${coreSection.section} no disponible:`, respuesta.reason);
                return;
            }
            const sectionContent = respuesta.value;
            if (!sectionContent || sectionContent.length <= 50) return;

            // Limpiar HTML para preview
            const plainText = sectionContent
                .replace(/<[^>]*>/g, ' ')
                .replace(/\\n/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();

            // Recortar para mostrar solo preview
            // Corta en el final de frase más cercano (o, si no hay, en el último espacio): antes se
            // cortaba a media palabra («tiene disminuido el vo...», Fable A15).
            let preview = plainText;
            if (plainText.length > 300) {
                const trozo = plainText.substring(0, 300);
                const punto = trozo.lastIndexOf('. ');
                const espacio = trozo.lastIndexOf(' ');
                preview = punto >= 150 ? trozo.substring(0, punto + 1) + ' ...'
                    : (espacio > 0 ? trozo.substring(0, espacio) : trozo) + '...';
            }

            results.checks.push({
                context: null, // No es contexto específico
                label: coreSection.label,
                section: coreSection.section,
                status: 'info', // Estado base informativo
                // Hasta el 20/11/2026 decía «Ver información completa»: parecía un enlace y no lo
                // era. Leer el apartado entero es el botón de la tarjeta (mejora 10 de claridad).
                message: '',
                excerpt: preview,
                isCore: true
            });
        });

        // 2. Para cada contexto ACTIVO, SIEMPRE mostrar sección correspondiente
        // Principio: "Siempre Revisar, Nunca Asumir" - evitar falsos negativos clínicos
        //
        // SIN TRIÁNGULO EN LA ETIQUETA. Hasta el 19/09/2026 el label se construía como
        // `⚠️ ${mapping.label}` y eso contradecía lo que hace este código: no se emite juicio de
        // gravedad, se dice que el tema SE MENCIONA y se manda a la sección oficial. Un icono de
        // peligro sobre un mensaje neutro es señal nuestra con aspecto de dato de la fuente.
        //
        // Y como el bloque de abajo muestra la sección SIEMPRE que el contexto está activo, ese
        // triángulo salía en todos los contextos de todos los medicamentos: una advertencia que
        // aparece siempre no advierte, solo enseña a ignorar el triángulo. Peor aún, el mismo
        // símbolo se usaba cuando la sección NO estaba disponible, donde significa lo contrario.
        // El icono de estado (la lupa) y el badge ya dicen lo que hay que decir.
        //
        // Es la misma corrección que la sesión 68 hizo en excipientes: la señal la retira quien
        // la puso, no se amplía para justificarla.
        const rawSections = new Map();
        const getRawSection = section => {
            if (!rawSections.has(section)) {
                rawSections.set(section, this._request(`/docSegmentado/contenido/1?nregistro=${nregistro}&seccion=${section}`, peticion));
            }
            return rawSections.get(section);
        };
        // Qué apartados pide cada contexto. Una sola regla, usada por el precalentado de abajo y
        // por el bucle que pinta, para que no puedan decir cosas distintas.
        const seccionesDe = (contextKey, mapping) => mapping.sections
            || (contextKey === 'elderly' ? ['4.2', '4.4'] : [mapping.section]);

        // PRECALENTADO, 2026-10-05. El bucle de abajo recorre los contextos EN SERIE, así que la
        // sección del segundo contexto no se pedía hasta que había llegado la del primero. Con
        // cinco contextos encendidos eso eran cinco esperas encadenadas; medido con los siete,
        // 5,3 s de reloj en un momento de CIMA lento, con la ficha en blanco mientras tanto.
        //
        // Lanzarlas aquí todas a la vez no cambia NADA de lo que se pide ni del orden en que se
        // pinta: `getRawSection` memoiza por apartado, así que los contextos que comparten
        // sección (embarazo y lactancia, las dos la 4.6) siguen siendo una sola petición, y el
        // bucle encuentra la promesa ya en vuelo en lugar de empezarla. El `.catch` vacío solo
        // evita el aviso de promesa rechazada sin manejar: quien decide qué hacer con el fallo
        // sigue siendo el bucle, que ya lo pinta como «Error al cargar».
        //
        // Solo en navegador: el fallback sin DOMParser (bancos Node) no pasa por `getRawSection`,
        // y precalentar allí serían peticiones que nadie llega a usar.
        if (typeof DOMParser !== 'undefined') {
            for (const [contextKey, isActive] of Object.entries(patientContext || {})) {
                if (!isActive || !contextMapping[contextKey]) continue;
                for (const section of seccionesDe(contextKey, contextMapping[contextKey])) {
                    getRawSection(section).catch(() => {});
                }
            }
        }

        for (const [contextKey, isActive] of Object.entries(patientContext || {})) {
            if (!isActive || !contextMapping[contextKey]) continue;

            const mapping = contextMapping[contextKey];

            // El navegador conserva grupos y tablas originales de CIMA. El fallback mantiene
            // el contrato de los consumidores sin DOMParser (bancos Node).
            if (typeof DOMParser !== 'undefined') {
                const requested = seccionesDe(contextKey, mapping);
                const responses = await Promise.allSettled(requested.map(getRawSection));
                const sections = responses.map((response, i) => {
                    if (response.status === 'rejected') {
                        return { section: requested[i], status: 'unknown', message: 'Error al cargar — revisar la ficha completa', groups: [], displayOrder: [] };
                    }
                    try { return this._contextSectionPassages(response.value, mapping, requested[i]); }
                    catch (error) {
                        console.warn(`No se pudo analizar ${requested[i]} de ${nregistro}:`, error);
                        return { section: requested[i], status: 'unknown', message: 'Error al leer — revisar la ficha completa', groups: [], displayOrder: [] };
                    }
                });
                const available = sections.some(s => s.status === 'review');
                const partial = sections.some(s => s.status === 'unknown');
                const matched = sections.some(s => s.groups.length);
                results.checks.push({
                    context: contextKey, label: mapping.label, section: mapping.section,
                    status: available ? 'review' : 'unknown',
                    message: partial && available ? 'Carga parcial — revisar también la ficha completa'
                        : matched ? 'Coincidencias textuales — revisar la fuente'
                        : available ? 'No se localizó una mención literal — revisar los apartados completos'
                        : 'Secciones no disponibles — verificar ficha técnica',
                    excerpt: null, match: null, sections, isContextSpecific: true
                });
                continue;
            }

            try {
                const sectionContent = await this.getDocSeccion(nregistro, mapping.section, 1, peticion);

                if (!sectionContent || sectionContent.length < 50) {
                    results.checks.push({
                        context: contextKey,
                        label: mapping.label,
                        section: mapping.section,
                        status: 'unknown',
                        message: 'Sección no disponible - verificar ficha técnica',
                        excerpt: null,
                        isContextSpecific: true
                    });
                    continue;
                }

                // EL EXTRACTO ES DEL CONTEXTO, O NO ES. Corregido el 21/09/2026.
                //
                // Hasta hoy aquí se construía un `preview` con los PRIMEROS 400 caracteres de la
                // sección y se mostraba siempre, ignorando el `excerpt` que `_analyzeSection` ya
                // devuelve centrado en la coincidencia. Como embarazo y lactancia comparten la
                // 4.6 y el embarazo va primero en casi todas las fichas, pulsar «Lactancia»
                // enseñaba el principio del apartado de embarazo: se leía texto de OTRO contexto
                // creyendo que era del propio. No es lentitud ni fricción, es mostrar
                // información equivocada en una pantalla clínica.
                //
                // Regla: si hay coincidencia literal del contexto, se muestra su entorno; si no
                // la hay, NO se muestra el inicio arbitrario de la sección. Y la ausencia de
                // coincidencia textual no se convierte en «seguro» ni en «sin riesgo» — se dice
                // que no se localizó mención literal y se manda a leer el apartado entero, que
                // es lo mismo que hace el bloque de arriba cuando la sección no está disponible.
                // Espejo, no juez, también cuando el espejo no encuentra nada.
                // Primero las palabras que NOMBRAN el contexto. Solo si ninguna aparece se
                // mira con los indicios, que son los que se confunden de tema. Ver el
                // comentario de `contextMapping`.
                let analysis = this._analyzeSection(sectionContent, mapping.keywords);
                if (analysis.status === 'safe' && mapping.indicios?.length) {
                    analysis = this._analyzeSection(sectionContent, mapping.indicios);
                }

                const hayMencion = analysis.status !== 'safe' && !!analysis.excerpt;

                // NUNCA 'safe' con el contexto activo: la ausencia de keywords no descarta riesgo.
                const finalStatus = analysis.status === 'safe' ? 'review' : analysis.status;
                const finalMessage = hayMencion
                    ? analysis.message
                    : 'No se localizó una mención literal — revisar el apartado completo';

                results.checks.push({
                    context: contextKey,
                    label: mapping.label,
                    section: mapping.section,
                    status: finalStatus,
                    message: finalMessage,
                    excerpt: hayMencion ? analysis.excerpt : null,
                    // Solo si hubo mención literal: sin ella no hay nada que resaltar y el
                    // enlace tiene que seguir llevando al apartado entero, como hasta ahora.
                    match: hayMencion ? analysis.match : null,
                    isContextSpecific: true
                });
            } catch (error) {
                results.checks.push({
                    context: contextKey,
                    label: mapping.label,
                    section: mapping.section,
                    status: 'unknown',
                    message: 'Error al cargar - verificar manualmente',
                    excerpt: null,
                    isContextSpecific: true
                });
            }
        }

        return results;
    }

    // ============================================
    // DRUG INTERACTIONS CHECKER (Section 4.5)
    // ============================================

    /**
     * Una ficha cuya sección no se pudo leer, con el motivo, para que la pantalla lo diga en vez
     * de dar la sección por leída y sin menciones.
     *   - `fallo`: CIMA no contestó o dio un error (red, 5xx, tiempo agotado). Reintentar tiene
     *     sentido.
     *   - `sin_seccion`: CIMA contestó que no expone ese texto (204, cuerpo vacío o la sección
     *     vacía). Reintentar no cambia nada, pero tampoco es un «no aparece».
     * @param {{nregistro: string, nombre: string}} med
     * @param {Error|null} error - null si CIMA contestó con la sección vacía
     */
    static fichaNoLeida(med, error) {
        const sinSeccion = !error || error.code === 'NO_CONTENT';
        return {
            nregistro: med?.nregistro,
            nombre: med?.nombre || String(med?.nregistro || ''),
            motivo: sinSeccion ? 'sin_seccion' : 'fallo',
        };
    }

    /**
     * Analiza interacciones entre múltiples medicamentos
     * Consulta sección 4.5 de cada FT y busca menciones cruzadas
     * @param {Array} medicamentos - Array de {nregistro, nombre, pactivos}
     * @returns {Promise<Object>} Interacciones encontradas
     */
    async analyzeInteractions(medicamentos) {
        if (!medicamentos || medicamentos.length < 2) {
            return {
                medicamentos: medicamentos?.map(m => m.nombre) || [],
                interactions: [],
                status: 'error',
                message: 'Se necesitan al menos 2 medicamentos para analizar interacciones'
            };
        }

        // Enriquecer marca→principio activo. Las listas de búsqueda de CIMA no traen
        // `pactivos` (solo el detalle). Sin él, _getInteractionSearchTerms solo dispone
        // de la 1ª palabra del nombre comercial, lo que produce FALSOS NEGATIVOS con
        // marcas de fantasía (p. ej. "Aldactone", cuya interacción figura en la FT como
        // "espironolactona"). Se resuelve aquí para que cualquier origen (verificador
        // manual, análisis de favoritos) se beneficie. getMedicamento está cacheado.
        const enriched = await Promise.all(medicamentos.map(async (med) => {
            if (med.pactivos && String(med.pactivos).trim()) return med;
            try {
                const details = await this.getMedicamento(med.nregistro);
                const pa = (details?.principiosActivos || [])
                    .map(p => p.nombre).filter(Boolean).join(', ');
                return pa ? { ...med, pactivos: pa } : med;
            } catch {
                return med; // Degradación grácil: se mantiene el comportamiento anterior
            }
        }));

        // `noLeidas`: las fichas cuya 4.5 no se pudo leer (hallazgo 1 de la revisión de Fable,
        // 11/11/2026). Antes el fallo se tragaba aquí con un `console.warn` y la pantalla decía
        // «Sin coincidencias… en las secciones 4.5 de sus fichas técnicas» sin haber leído ninguna.
        // Lo que no se ha leído no se puede dar por ausente: quien pinte esto lo mira primero.
        const results = {
            medicamentos: enriched.map(m => m.nombre),
            interactions: [],
            status: 'success',
            sectionsAnalyzed: 0,
            noLeidas: []
        };

        // Para cada medicamento, obtener sección 4.5 y buscar menciones de otros
        for (const med of enriched) {
            try {
                let section45;
                try {
                    section45 = await this.getDocSeccion(med.nregistro, '4.5');
                } catch (error) {
                    console.warn(`No se pudo obtener sección 4.5 de ${med.nombre}:`, error);
                    results.noLeidas.push(CimaAPI.fichaNoLeida(med, error));
                    continue;
                }
                if (!section45) {
                    results.noLeidas.push(CimaAPI.fichaNoLeida(med, null));
                    continue;
                }
                results.sectionsAnalyzed++;

                // Un texto corto («No se han realizado estudios de interacciones») SÍ es una
                // lectura: no menciona a nadie, y eso es un cero real.
                if (section45.length < 50) continue;

                // Buscar menciones de los otros medicamentos
                for (const otherMed of enriched) {
                    if (otherMed.nregistro === med.nregistro) continue;

                    const searchTerms = this._getInteractionSearchTerms(otherMed);
                    const mention = this._findInteractionMention(section45, searchTerms);

                    if (mention.found) {
                        // Espejo, no juez: registramos la MENCIÓN literal de un fármaco en
                        // la 4.5 de otro (par + fuente + excerpt). No clasificamos la
                        // gravedad — hacerlo es inferencia no validada sobre texto libre.
                        // La interpretación se delega al criterio profesional o a la
                        // consulta con IA externa que ofrece la propia pantalla.
                        results.interactions.push({
                            drug1: med.nombre,
                            drug2: otherMed.nombre,
                            matchedTerm: mention.term,
                            source: `Sección 4.5 de ${med.nombre.split(' ')[0]}`,
                            excerpt: mention.excerpt
                        });
                    }
                }
            } catch (error) {
                // Un fallo AL ANALIZAR una ficha ya leída: tampoco se puede dar por buena.
                console.warn(`No se pudo analizar la sección 4.5 de ${med.nombre}:`, error);
                results.noLeidas.push(CimaAPI.fichaNoLeida(med, error));
            }
        }

        // Eliminar duplicados (A→B y B→A son la misma interacción)
        results.interactions = this._deduplicateInteractions(results.interactions);

        return results;
    }

    /**
     * Analiza una lista de medicamentos buscando un síntoma específico en la sección 4.8
     * @param {Array} medicamentos - Array de {nregistro, nombre}
     * @param {string} sintoma - Término a buscar (ej: "tos", "epigastralgia")
     * @returns {Promise<Object>} Coincidencias encontradas
     */
    async analyzeSymptom(medicamentos, sintoma) {
        if (!medicamentos || medicamentos.length === 0 || !sintoma) {
            return { matches: [], status: 'error', message: 'Datos incompletos' };
        }

        const normalizedSymptom = sintoma.toLowerCase().trim();
        // `noLeidas`, igual que en `analyzeInteractions` (hallazgo 2 de la revisión de Fable,
        // 11/11/2026): un fallo de red devolvía lo mismo que «no aparece» y la pantalla pintaba
        // «No encontrado» con el check verde.
        const results = {
            sintoma: sintoma,
            matches: [],
            noLeidas: []
        };

        // Analizar cada medicamento
        const promises = medicamentos.map(async med => {
            try {
                let content;
                try {
                    content = await this.getDocSeccion(med.nregistro, '4.8');
                } catch (error) {
                    console.warn(`No se pudo obtener sección 4.8 de ${med.nombre}:`, error);
                    results.noLeidas.push(CimaAPI.fichaNoLeida(med, error));
                    return null;
                }
                if (!content) {
                    results.noLeidas.push(CimaAPI.fichaNoLeida(med, null));
                    return null;
                }

                // Texto DECODIFICADO y plegado (ver `textoFT`): sobre el HTML crudo, «náuseas»
                // no casaba con `n&#225;useas` y la respuesta era «no aparece».
                const cleanText = CimaAPI.textoFT(content);
                const lowerText = CimaAPI.plegar(cleanText);

                // Coincidencia por PALABRA COMPLETA: evita falsos positivos por subcadena
                // (p. ej. "tos" dentro de "daTOS"), que mostraban el extracto de otra reacción.
                // Alineado con la regla antifalsos de la búsqueda (sesión 14).
                // Lo escribe el usuario: sin ñ, cada n admite también ñ (ver `patronTermino`).
                const symptomRe = CimaAPI.patronTermino(normalizedSymptom, { origen: 'usuario' });
                if (symptomRe.test(lowerText)) {
                    // Encontrado! Extraer contexto
                    const context = this._extractSymptomContext(cleanText, normalizedSymptom);
                    return {
                        med: med,
                        match: true,
                        context: context
                    };
                }
            } catch (error) {
                console.warn(`Error analizando síntomas en ${med.nombre}:`, error);
                results.noLeidas.push(CimaAPI.fichaNoLeida(med, error));
            }
            return null;
        });

        const matches = await Promise.all(promises);
        results.matches = matches.filter(m => m !== null);

        return results;
    }

    /**
     * Extrae un fragmento de texto alrededor del síntoma encontrado
     * @private
     */
    _extractSymptomContext(text, term) {
        // `text` es el de `textoFT` (decodificado). Se busca en su versión plegada, que tiene la
        // MISMA longitud, y se corta del original: el extracto dice lo que dice la ficha.
        const plegado = CimaAPI.plegar(text);
        // Localizar la PALABRA COMPLETA (no subcadena) para centrar el extracto en la
        // aparición real del síntoma, no en un falso positivo previo (p. ej. "datos").
        const palabra = () => CimaAPI.patronTermino(term, { origen: 'usuario' });
        const m = palabra().exec(plegado);
        const index = m ? m.index : 0;

        // Tomar unos 60 caracteres antes y después para dar contexto
        const start = Math.max(0, index - 60);
        const end = Math.min(text.length, index + term.length + 80);

        // Resaltar solo la palabra completa (coherente con la detección). El texto ya está
        // decodificado, así que cada trozo se ESCAPA: el extracto se pinta como HTML.
        const trozo = text.substring(start, end);
        const trozoPlegado = plegado.substring(start, end);
        let html = '';
        let desde = 0;
        for (const hit of trozoPlegado.matchAll(palabra())) {
            html += CimaAPI.escaparHtml(trozo.slice(desde, hit.index))
                + `<strong>${CimaAPI.escaparHtml(trozo.slice(hit.index, hit.index + hit[0].length))}</strong>`;
            desde = hit.index + hit[0].length;
        }
        html += CimaAPI.escaparHtml(trozo.slice(desde));

        return (start > 0 ? '...' : '') + html + (end < text.length ? '...' : '');
    }

    /**
     * Extrae términos de búsqueda de un medicamento
     * @private
     */
    _getInteractionSearchTerms(med) {
        const terms = [];

        // Primera palabra del nombre comercial, SOLO si es marca (SINTROM, PLENUR). Si es una
        // palabra del propio principio («ACIDO» de ACIDO FOLICO ARISTO, «PARACETAMOL» de
        // PARACETAMOL KERN), ya la cubren las formas completas, y suelta atribuía al ácido fólico
        // pasajes sobre ácido fíbrico, acetilsalicílico o clavulánico (revisión de Codex, 03/10).
        const firstName = med.nombre.split(' ')[0].toLowerCase();
        const palabrasPrincipio = new Set(CimaAPI.plegar(`${med.pactivos || ''} ${med.vtm?.nombre || ''}`).split(/[\s,\/+]+/));
        if (firstName.length > 3 && !palabrasPrincipio.has(CimaAPI.plegar(firstName))) {
            terms.push(firstName);
        }

        // Principios activos
        if (med.pactivos) {
            const activos = med.pactivos.split(/[,\/+]/).map(pa => pa.trim().toLowerCase());
            activos.forEach(pa => {
                if (pa.length > 3) terms.push(pa);
            });
            // CIMA da el principio activo con la SAL y en orden de catálogo, en mayúsculas y sin
            // tildes: «ACETILSALICILICO ACIDO», «LITIO CARBONATO», «AMIODARONA HIDROCLORURO».
            // La 4.5 no escribe así nunca, de modo que esos términos no casaban jamás. Medido el
            // 03/10/2026 en 18 fármacos frecuentes de primaria (306 pares): se detectaban 30
            // menciones y había 68, entre ellas acenocumarol con AAS y con amiodarona, digoxina
            // con amiodarona e IECA, espironolactona y AINE con litio.
            //
            // Se añaden dos formas, sin quitar las de antes: el principio SIN LA SAL, con todas sus
            // demás palabras («litio», «amiodarona», «interferon beta-1b») y, si la sal era
            // «ácido», el orden natural («acido valproico»). Nada más: la versión del 03/10 que
            // se quedaba con la PRIMERA palabra hizo de «PROTEÍNA C» «proteina» y de «INTERFERÓN
            // BETA-1B» «interferon», y atribuía a Beriplex o Betaferon pasajes de otra cosa
            // (revisión de Codex). Un subtipo no se trunca nunca. El nombre sin sal tampoco se
            // usa si queda en un genérico («calcio», «hierro»).
            for (const pa of activos) this._formasSinSal(pa).forEach(t => terms.push(t));
        }

        // El VTM de CIMA trae el nombre en lenguaje natural («ácido valproico» de DEPAKINE, cuyo
        // principio activo es «VALPROATO SODIO»): si está, también se busca.
        if (med.vtm?.nombre) {
            for (const parte of String(med.vtm.nombre).split(/\s*\+\s*|,\s*/)) {
                const t = parte.trim().toLowerCase();
                if (t.length > 3 && !CimaAPI.BASE_GENERICA.has(CimaAPI.plegar(t))) terms.push(t);
                this._formasSinSal(t).forEach(f => terms.push(f));
            }
        }

        // Eliminar duplicados, y los genéricos venga de donde venga el término: «glucosa» (de
        // GLUCOSALINO) casaba con «glucosa en sangre» en la 4.5 de enalapril, AAS o levotiroxina,
        // que es una determinación analítica y no el medicamento. Ya pasaba antes del 03/10.
        return [...new Set(terms.map(t => CimaAPI.plegar(t)))].filter(t => !CimaAPI.BASE_GENERICA.has(t));
    }

    /** Nombre sin sal y orden natural de «X ácido». Ver `_getInteractionSearchTerms`. */
    _formasSinSal(pa) {
        const formas = [];
        const palabras = CimaAPI.plegar(pa).split(/\s+/).filter(p => p && !CimaAPI.SAL_PRINCIPIO.has(p));
        const sinSal = palabras.join(' ');
        if (sinSal.length > 3 && !CimaAPI.BASE_GENERICA.has(sinSal)) formas.push(sinSal);   // «acido folico»
        if (palabras.length === 2 && palabras[1] === 'acido') formas.push(`acido ${palabras[0]}`);
        return formas;
    }

    // Palabras de sal, hidrato o forma química que CIMA añade al principio activo y que la 4.5 no
    // usa al nombrar el fármaco. Solo aniones, hidratos y adjetivos de sal: los cationes que SON
    // el fármaco (litio) no están.
    static SAL_PRINCIPIO = new Set(['sodio', 'sodico', 'sodica', 'potasico', 'potasica', 'calcico', 'calcica',
        'magnesico', 'magnesica', 'hemicalcico', 'hemicalcica', 'maleato', 'hidrocloruro', 'clorhidrato', 'carbonato',
        'hidrato', 'monohidrato', 'dihidrato', 'trihidrato', 'hemihidrato', 'sesquihidrato', 'anhidro', 'anhidra',
        'hidrogenosulfato', 'besilato', 'mesilato', 'tartrato', 'succinato', 'fumarato', 'citrato', 'acetato',
        'fosfato', 'sulfato', 'bromuro', 'bromhidrato', 'cloruro', 'nitrato', 'lisina', 'arginina', 'trometamol',
        'dipropionato', 'propionato', 'hidrobromuro', 'oxalato', 'dihidrocloruro']);

    // Nombres demasiado genéricos para buscarlos sueltos en una 4.5 como identidad de un fármaco:
    // la ficha los usa como analito, nutriente o clase («glucosa en sangre», «antagonistas del
    // calcio», «niveles de sodio»).
    static BASE_GENERICA = new Set(['calcio', 'magnesio', 'potasio', 'sodio', 'hierro', 'zinc', 'aluminio', 'insulina',
        'vitamina', 'hidroxido', 'oxido', 'sales', 'toxina', 'factor', 'inmunoglobulina', 'extracto', 'aceite',
        'glucosa', 'fructosa', 'sacarosa', 'lactosa', 'agua', 'oxigeno', 'proteina', 'interferon', 'acido']);

    /**
     * Busca menciones de términos en el texto de la sección
     * @private
     */
    _findInteractionMention(htmlContent, searchTerms) {
        // Texto decodificado y plegado (ver `textoFT`); el plegado conserva las posiciones, así
        // que el extracto se corta del texto tal como lo escribe la ficha.
        const plainText = CimaAPI.textoFT(htmlContent);
        const lowerText = CimaAPI.plegar(plainText);

        for (const term of searchTerms) {
            // PALABRA COMPLETA, a los dos lados: con frontera solo delante, «glucosa» (GLUCOSALINO)
            // casaba con «glucosamina» en la 4.5 de SINTROM (revisión de Codex). Es identidad de
            // un fármaco: ni subcadena ni prefijo. Términos de lista: la ñ es estricta.
            const hit = CimaAPI.patronTermino(term, { modo: 'palabra', origen: 'lista' }).exec(lowerText);
            const idx = hit ? hit.index : -1;
            if (idx !== -1) {
                // Extraer contexto amplio. Escapado: el texto ya está decodificado y se pinta como HTML.
                const start = Math.max(0, idx - 80);
                const end = Math.min(plainText.length, idx + term.length + 150);
                const excerpt = (start > 0 ? '...' : '') +
                    CimaAPI.escaparHtml(plainText.substring(start, end).trim()) +
                    (end < plainText.length ? '...' : '');

                return {
                    found: true,
                    term: term,
                    excerpt: excerpt
                };
            }
        }

        return { found: false };
    }

    /**
     * Elimina interacciones duplicadas (A→B y B→A)
     * @private
     */
    _deduplicateInteractions(interactions) {
        const seen = new Set();
        return interactions.filter(i => {
            const key = [i.drug1, i.drug2].sort().join('|');
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }

    /**
     * Analiza el contenido de una sección buscando palabras clave
     * @private
     */
    /**
     * Las entidades NOMBRADAS que CIMA usa de verdad. No se pretende cubrir HTML entero: se
     * decodifican los numéricos (que es como la AEMPS manda los acentos) y estas pocas. Las de
     * marcado (`&lt;`, `&gt;`, `&amp;`, `&quot;`, `&apos;`) se dejan fuera a propósito — ver el
     * comentario de `_analyzeSection`.
     */
    static ENTIDADES_NOMBRADAS = {
        nbsp: 160, aacute: 225, eacute: 233, iacute: 237, oacute: 243, uacute: 250,
        ntilde: 241, uuml: 252, ordm: 186, ordf: 170, deg: 176, micro: 181,
        Aacute: 193, Eacute: 201, Iacute: 205, Oacute: 211, Uacute: 218, Ntilde: 209,
        laquo: 171, raquo: 187, mdash: 8212, ndash: 8211, hellip: 8230, plusmn: 177,
    };

    /**
     * Etiquetas que en HTML abren o cierran un BLOQUE. Importan por una razón concreta y
     * medida: el algoritmo de text fragments del navegador no busca a través de una frontera
     * de bloque, así que un fragmento que empiece en un rótulo y siga en el párrafo de debajo
     * no casa jamás. Y CIMA maqueta exactamente así — comprobado el 22/09/2026 en las fichas
     * de paracetamol, amoxicilina e ibuprofeno, donde «Lactancia» o «Insuficiencia renal»
     * viven en su propio `<p>`, con el texto en el siguiente.
     */
    static ETIQUETAS_BLOQUE = new Set([
        'p', 'br', 'div', 'li', 'ul', 'ol', 'tr', 'td', 'th', 'table', 'tbody', 'thead',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'section', 'blockquote', 'dt', 'dd', 'dl',
    ]);

    /** Cuántas palabras se cogen a cada lado de la coincidencia para formar el ancla. */
    static ANCLA_PALABRAS_LADO = 4;

    /**
     * Palabras de puro andamiaje gramatical. No se recortan por estética: el ancla se RESALTA
     * en la ficha oficial, y un resalte que empieza en «y» y acaba en «un mayor» —lo que salía
     * en gabapentina antes del 22/09/2026— se lee como un trozo arrancado a mitad de frase y
     * hace dudar de si el enlace ha acertado. Solo se recortan en los BORDES, nunca dentro, y
     * nunca las que forman parte de la coincidencia.
     */
    static ANCLA_PALABRAS_VACIAS = new Set([
        'y', 'o', 'u', 'e', 'ni', 'que', 'de', 'del', 'al', 'a', 'en', 'con', 'sin', 'por',
        'para', 'como', 'segun', 'según', 'sobre', 'entre', 'desde', 'hasta', 'ante', 'tras',
        'el', 'la', 'lo', 'los', 'las', 'un', 'una', 'unos', 'unas', 'su', 'sus', 'se', 'si',
        'es', 'son', 'ha', 'han', 'ser', 'este', 'esta', 'estos', 'estas', 'ese', 'esa',
        'mas', 'más', 'muy', 'tan', 'no', 'ver', 'tal', 'otro', 'otra', 'otros', 'otras',
    ]);

    /**
     * Cuántos caracteres necesita el ancla para mandarse al navegador.
     *
     * No es un número estético. Un ancla corta casa en cualquier parte del documento, y el
     * navegador salta a la PRIMERA coincidencia de toda la ficha, no a la de la sección que
     * pide el enlace. Medido el 22/09/2026 sobre 7 fichas reales y 35 coincidencias: con una
     * sola palabra, **20 de 35 aterrizaban en otra sección** —casi siempre la 4.2—, y el
     * médico habría leído texto de otro apartado creyendo que era el de su contexto. Que es
     * el mismo defecto que 2fcfea4 y a2ad8f7 vinieron a corregir, vestido de mejora.
     */
    static ANCLA_MIN_CARACTERES = 18;

    /**
     * El trozo de frase que se le pide al navegador que resalte, o `null` si no hay ninguno
     * lo bastante específico.
     *
     * Se saca del texto **tal como está en la ficha** (con sus tildes), no de la keyword: el
     * navegador compara sin plegar acentos, así que mandar «geriatricos» donde la fuente pone
     * «geriátricos» no resalta nada.
     *
     * Tres límites, y los tres por la misma razón —que el fragmento case donde debe o no case
     * en absoluto, nunca en el sitio equivocado—:
     *
     *  1. NO CRUZA FRONTERA DE BLOQUE. Es la restricción real del navegador, y CIMA pone los
     *     rótulos en su propio `<p>`.
     *  2. NO CRUZA FINAL DE FRASE (`.`, `;`, `:`). Un ancla que salta de una oración a la
     *     siguiente es más larga pero no más fiable, y cuesta lo mismo.
     *  3. SE EXPANDE A PALABRA COMPLETA. `contextMapping` declara prefijos a propósito
     *     (`nefrotóxi`, `amamant`) y el navegador exige límites de palabra: un fragmento
     *     cortado a media palabra no casaría nunca.
     *
     * Y se descarta el ancla que ocupa un BLOQUE ENTERO. Un bloque que empieza y acaba justo
     * donde acaba el ancla es un rótulo («Insuficiencia renal» en su propio `<p>`), y los
     * rótulos se repiten entre apartados: eso es lo que los hace rótulos. Medido el 22/09/2026
     * sobre 9 fichas: los 3 únicos enlaces que aterrizaban en un apartado distinto del que
     * anunciaban eran exactamente esos, y los tres caían en la 4.2.
     *
     * Si lo que sale no llega al mínimo, se devuelve `null` y el enlace se queda en el ancla
     * de sección, que es lo que hacía antes de esto. Degradar es correcto; acertar la sección
     * equivocada, no.
     */
    _anclaDeTexto(plainText, fronteras, idx, largo) {
        const esLetra = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
        const corta = (i) => i < 0 || i >= plainText.length || fronteras[i]
            || plainText[i] === '.' || plainText[i] === ';' || plainText[i] === ':';

        let a = idx;
        let b = idx + largo;
        // Varias keywords llevan espacio de borde (`'alt '`, `'ast '`): sin recortarlo, la
        // expansión se comería la palabra vecina y el ancla sería otra cosa.
        while (a < b && !esLetra(plainText[a])) a++;
        while (b > a && !esLetra(plainText[b - 1])) b--;
        if (a >= b) return null;
        while (a > 0 && esLetra(plainText[a - 1]) && !corta(a - 1)) a--;
        while (b < plainText.length && esLetra(plainText[b]) && !corta(b)) b++;

        const lado = CimaAPI.ANCLA_PALABRAS_LADO;

        let i = a;
        for (let n = 0; n < lado && i > 0; n++) {
            let j = i;
            while (j > 0 && !esLetra(plainText[j - 1]) && !corta(j - 1)) j--;   // separadores
            while (j > 0 && esLetra(plainText[j - 1]) && !corta(j - 1)) j--;    // la palabra
            if (j === i) break;
            i = j;
        }

        let k = b;
        for (let n = 0; n < lado && k < plainText.length; n++) {
            let j = k;
            while (j < plainText.length && !esLetra(plainText[j]) && !corta(j)) j++;
            while (j < plainText.length && esLetra(plainText[j]) && !corta(j)) j++;
            if (j === k) break;
            k = j;
        }

        // ¿Se ha parado a los dos lados por frontera de bloque? Entonces el ancla ES el bloque.
        const abreBloque = i === 0 || !!fronteras[i - 1];
        const cierraBloque = k >= plainText.length || !!fronteras[k];
        if (abreBloque && cierraBloque) return null;

        // Los bordes se limpian de andamiaje gramatical, sin entrar nunca en la coincidencia.
        const vacias = CimaAPI.ANCLA_PALABRAS_VACIAS;
        const palabraDesde = (desde) => {
            let j = desde;
            while (j < plainText.length && esLetra(plainText[j])) j++;
            return plainText.slice(desde, j);
        };
        const palabraHasta = (hasta) => {
            let j = hasta;
            while (j > 0 && esLetra(plainText[j - 1])) j--;
            return plainText.slice(j, hasta);
        };
        const pelada = (w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

        while (i < a) {
            const w = palabraDesde(i);
            if (!w || !vacias.has(pelada(w))) break;
            let j = i + w.length;
            while (j < a && !esLetra(plainText[j])) j++;
            if (j >= a) break;
            i = j;
        }
        while (k > b) {
            const w = palabraHasta(k);
            if (!w || !vacias.has(pelada(w))) break;
            let j = k - w.length;
            while (j > b && !esLetra(plainText[j - 1])) j--;
            if (j <= b) break;
            k = j;
        }

        const ancla = plainText.slice(i, k).trim();
        return ancla.length >= CimaAPI.ANCLA_MIN_CARACTERES ? ancla : null;
    }


    _analyzeSection(content, keywords) {
        if (!content || typeof content !== 'string') {
            return { status: 'unknown', message: 'Sin información', excerpt: null, match: null };
        }

        // EL TÍTULO DE LA SECCIÓN NO ES EL CUERPO DE LA SECCIÓN. Corregido el 22/09/2026.
        //
        // `getDocSeccion` antepone el título de cada sección y subsección como `<strong>…</strong>`,
        // y el título de la 4.6 es «Fertilidad, embarazo y lactancia»: **contiene las palabras de los
        // dos contextos que comparten el apartado**. Buscando sobre el texto plano a secas, la
        // keyword «lactancia» casa en ese título —carácter ~5— y nunca llega al subapartado real de
        // lactancia, que en las fichas de paracetamol empieza pasado el carácter 500. Resultado: el
        // extracto de «Lactancia» volvía a ser el de embarazo, que es EXACTAMENTE el defecto que
        // 2fcfea4 quiso corregir el 21/09 y solo corrigió a medias. Ernesto lo vio en producción.
        //
        // Regla: **una coincidencia en el cuerpo gana a una coincidencia en un título.** No se
        // descartan los títulos, porque en la 4.2 el título de la subsección ES la coincidencia
        // buena («Pacientes de edad avanzada», «Pacientes con insuficiencia renal») y muchas veces
        // la única. Solo se posponen: se usa la del cuerpo si existe, y si no, la del título.
        //
        // Por eso el HTML se recorre UNA vez en vez de encadenar reemplazos: hace falta saber de
        // qué caracteres del texto plano venía cada uno, y los `.replace()` en cadena pierden esa
        // correspondencia.
        const bruto = [];
        const deTitulo = [];
        // Tercera anotación, para el ancla de texto: qué separadores son FRONTERA DE BLOQUE.
        // El navegador no busca un text fragment a través de una de ellas, así que el ancla
        // tampoco puede cruzarla. Ver `_anclaDeTexto`.
        const deFrontera = [];
        let dentroTitulo = false;
        for (let i = 0; i < content.length;) {
            if (content[i] === '<') {
                const fin = content.indexOf('>', i);
                if (fin === -1) {
                    // Un '<' suelto (un «< 30 ml/min» mal escapado) NO puede tragarse el resto de
                    // la sección: se trata como carácter normal, que es lo que hacía el regex.
                    bruto.push(content[i]); deTitulo.push(dentroTitulo); deFrontera.push(false);
                    i += 1;
                    continue;
                }
                const etiqueta = content.slice(i + 1, fin).toLowerCase().trim();
                if (etiqueta === 'strong' || etiqueta === 'b') dentroTitulo = true;
                else if (etiqueta === '/strong' || etiqueta === '/b') dentroTitulo = false;
                const nombreEtiqueta = etiqueta.replace(/^\//, '').split(/[\s/]/)[0];
                bruto.push(' '); deTitulo.push(dentroTitulo);   // la etiqueta cuenta como separador
                deFrontera.push(CimaAPI.ETIQUETAS_BLOQUE.has(nombreEtiqueta));
                i = fin + 1;
                continue;
            }
            // CIMA manda a veces los saltos de línea como literales escapados («\n»).
            if (content[i] === '\\' && (content[i + 1] === 'n' || content[i + 1] === 'r')) {
                bruto.push(' '); deTitulo.push(dentroTitulo); deFrontera.push(true);
                i += 2;
                continue;
            }
            // LAS ENTIDADES SE DECODIFICAN. CIMA manda TODOS los acentos como entidades numéricas
            // («disfunci&#243;n hep&#225;tica y renal grave»), así que buscar sobre el texto crudo
            // hacía imposible que casara ninguna keyword con tilde — 32 de las 125 declaradas en
            // `contextMapping`, entre ellas «insuficiencia hepática», «función renal»,
            // «conducción» y «pacientes geriátricos». Y las variantes sin tilde que alguien añadió
            // para compensar tampoco casaban, porque la tilde SÍ está en la fuente, solo que
            // codificada. Medido el 22/09/2026 sobre la 4.4 de ANTIDOL 1 G.
            if (content[i] === '&') {
                const fin = content.indexOf(';', i);
                if (fin !== -1 && fin - i <= 10) {
                    const cuerpo = content.slice(i + 1, fin);
                    let cp = null;
                    if (/^#x[0-9a-f]+$/i.test(cuerpo)) cp = parseInt(cuerpo.slice(2), 16);
                    else if (/^#\d+$/.test(cuerpo)) cp = parseInt(cuerpo.slice(1), 10);
                    else {
                        // Exacta primero: `&Aacute;` no es `&aacute;`, y el extracto se muestra.
                        const tabla = CimaAPI.ENTIDADES_NOMBRADAS;
                        const cod = tabla[cuerpo] !== undefined ? tabla[cuerpo] : tabla[cuerpo.toLowerCase()];
                        if (cod !== undefined) cp = cod;
                    }
                    // NUNCA se decodifica a `< > & " '`: el extracto se inserta como HTML en el
                    // modal, así que devolver esos caracteres convertiría texto de la ficha en
                    // marcado. Se dejan tal cual, que es lo que ya hacía el código anterior.
                    if (cp !== null && !Number.isNaN(cp) && ![38, 34, 39, 60, 62].includes(cp)) {
                        const decodificado = String.fromCodePoint(cp);
                        // Un NBSP es un espacio, no una letra: si no, pega palabras vecinas.
                        bruto.push(cp === 160 ? ' ' : decodificado);
                        deTitulo.push(dentroTitulo); deFrontera.push(false);
                        i = fin + 1;
                        continue;
                    }
                }
            }
            bruto.push(content[i]); deTitulo.push(dentroTitulo); deFrontera.push(false);
            i += 1;
        }

        // Colapsar los espacios SIN perder la anotación: se construyen los dos arrays a la vez.
        const chars = [];
        const marcas = [];
        const fronteras = [];
        let previoEsEspacio = true;   // arranca en true para no dejar espacio inicial (sustituye al trim)
        let fronteraPendiente = false;
        for (let i = 0; i < bruto.length; i++) {
            const c = bruto[i];
            if (c === ' ' || c === '\n' || c === '\r' || c === '\t') {
                // Varias etiquetas seguidas («</p> <p>») colapsan en UN espacio: si cualquiera
                // de ellas era frontera, el espacio superviviente tiene que seguir siéndolo.
                if (deFrontera[i]) fronteraPendiente = true;
                if (previoEsEspacio) {
                    if (fronteraPendiente && fronteras.length) fronteras[fronteras.length - 1] = true;
                    fronteraPendiente = false;
                    continue;
                }
                // El espacio conserva SU marca: si no, «edad avanzada» dentro de «Pacientes de edad
                // avanzada» dejaría de contar como rótulo por el espacio de en medio y ganaría a una
                // mención real del cuerpo, que es justo al revés de lo que se busca.
                chars.push(' '); marcas.push(deTitulo[i]); fronteras.push(fronteraPendiente || deFrontera[i]);
                fronteraPendiente = false;
                previoEsEspacio = true;
                continue;
            }
            chars.push(c); marcas.push(deTitulo[i]); fronteras.push(false);
            fronteraPendiente = false;
            previoEsEspacio = false;
        }
        while (chars.length && chars[chars.length - 1] === ' ') { chars.pop(); marcas.pop(); fronteras.pop(); }

        const plainText = chars.join('');

        // Y SE COMPARA PLEGANDO LOS ACENTOS, POR LOS DOS LADOS. Decodificar arregla la mitad del
        // desencuentro (la fuente); esto arregla la otra (la lista). `contextMapping` mezcla
        // «insuficiencia hepática» con «insuficiencia hepatica» precisamente porque nadie sabía de
        // qué lado estaba el fallo. Plegar hace irrelevante cómo se escriba cada una.
        //
        // El plegado conserva la LONGITUD —cada carácter precompuesto deja su letra base—, así que
        // las posiciones siguen valiendo para recortar el extracto sobre `plainText`, que es el
        // texto de verdad, con sus tildes.
        const plegar = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const lowerContent = plegar(plainText);

        // Espejo, no juez. Si el término aparece en la sección oficial, MedCheck
        // NO emite juicio de gravedad propio a partir de su análisis de texto
        // libre: hacerlo es inferencia no validada (falsos positivos y
        // acercamiento a "producto sanitario" MDSW). Se limita a señalar que el
        // tema se menciona y a remitir a la sección oficial para que el clínico
        // la lea y juzgue. Cualquier coincidencia recibe el mismo mensaje neutro
        // (sin distinguir "negado": esa lectura también es interpretación). La
        // gravedad solo la marcan fuentes oficiales estructuradas (notas AEMPS,
        // contexto determinista), no aquí.
        const caeEnteraEnTitulo = (desde, largo) => {
            for (let i = desde; i < desde + largo; i++) if (!marcas[i]) return false;
            return true;
        };

        let enCuerpo = null;    // la buena: el texto de verdad del apartado
        let enTitulo = null;    // la de reserva: solo el rótulo lo nombra

        // GANA LA MENCIÓN MÁS TEMPRANA DEL TEXTO, NO LA PRIMERA DE LA LISTA.
        // Corregido el 22/09/2026, con el caso que trajo Ernesto desde producción.
        //
        // Hasta hoy este bucle paraba en cuanto una keyword casaba, así que lo que decidía qué
        // se le enseñaba al médico era **el orden en que alguien escribió `contextMapping`**.
        // En la 4.4 de GABAPENTINA ALMUS 800 (70400), con contexto de edad:
        //
        //   «mayores de 65»  está en el carácter 1165 — «no ha habido estudios sistemáticos en
        //                    pacientes mayores de 65 años»
        //   «edad avanzada»  está en el 4571 — un inciso dentro de «Depresión respiratoria»
        //
        // y se mostraba la segunda, porque «edad avanzada» va antes en la lista. Desde fuera eso
        // se ve como lo que él describió: «a veces selecciona un texto, a veces otro algo
        // random». No era aleatorio, era un orden arbitrario decidiendo por el médico.
        //
        // La regla nueva es la del propio Ctrl+F: **la primera que aparece en el apartado**. No
        // inventa relevancia clínica —eso sería juzgar— y es la que el médico encontraría solo.
        // Sigue mandando el cuerpo sobre el rótulo, que es la regla de a2ad8f7.
        const mejor = (actual, cand) => {
            if (!actual) return cand;
            if (cand.idx < actual.idx) return cand;
            // A igual posición, la más larga: «población de edad avanzada» dice más que
            // «edad avanzada», y sin esto ganaría la que estuviera antes en la lista.
            if (cand.idx === actual.idx && cand.largo > actual.largo) return cand;
            return actual;
        };

        for (const keyword of keywords) {
            const kw = plegar(keyword);
            if (!kw) continue;
            let idx = lowerContent.indexOf(kw);
            while (idx !== -1) {
                if (!caeEnteraEnTitulo(idx, kw.length)) {
                    enCuerpo = mejor(enCuerpo, { idx, largo: kw.length });
                    break;   // de ESTA keyword ya tenemos su aparición más temprana en cuerpo
                }
                enTitulo = mejor(enTitulo, { idx, largo: kw.length });
                idx = lowerContent.indexOf(kw, idx + 1);
            }
        }

        const hallazgo = enCuerpo || enTitulo;
        if (hallazgo) {
            // EL EXTRACTO TAMPOCO CRUZA FRONTERA DE BLOQUE. Añadido el 22/09/2026.
            //
            // Los 60 caracteres de contexto por la izquierda se metían en el párrafo anterior,
            // y en la 4.6 el párrafo anterior a «Lactancia» es el de EMBARAZO: el check de
            // Lactancia acababa enseñando «…oligohidramnios y retraso en la osificación del
            // cráneo. Lactancia No se recomienda…». Es el mismo defecto que 2fcfea4 y a2ad8f7
            // corrigieron por otros dos caminos, entrando por un tercero.
            //
            // Un bloque es una unidad de sentido en la ficha. Se recorta ahí y punto; si queda
            // corto, queda corto, que es preferible a pegar dos párrafos distintos y que se
            // lean como uno.
            let start = Math.max(0, hallazgo.idx - 60);
            for (let i = hallazgo.idx - 1; i >= start; i--) {
                if (fronteras[i]) { start = i + 1; break; }
            }
            // HACIA DELANTE SÍ SE CRUZA, y es deliberado: por la derecha lo que sigue a la
            // mención es el texto que la desarrolla. Cuando la mención ES el rótulo —«Lactancia»
            // en su propio `<p>`, que es como maqueta CIMA—, cortar también aquí dejaba el
            // extracto en «...Lactancia...», que no dice nada. El riesgo está solo a la
            // izquierda, que es donde vive el tema anterior.
            let end = Math.min(plainText.length, hallazgo.idx + hallazgo.largo + 100);
            // Sin cortar la última palabra (como mucho 30 caracteres más).
            for (let tope = Math.min(plainText.length, end + 30); end < tope && /\S/.test(plainText[end]); end++);
            const excerpt = '...' + plainText.substring(start, end).trim() + '...';

            return {
                status: 'review',
                message: 'Mencionado en la ficha — revisar la sección oficial',
                excerpt,
                // Lo que casó, para que el enlace a CIMA pueda llevar a la frase y no solo al
                // apartado. Ya se sabía aquí desde siempre; simplemente no salía de la función.
                match: this._anclaDeTexto(plainText, fronteras, hallazgo.idx, hallazgo.largo)
            };
        }

        return { status: 'safe', message: 'Sin menciones relevantes', excerpt: null, match: null };
    }

    // ============================================
    // EQUIVALENCIAS (VMPP)
    // ============================================

    /**
     * Detalle de una presentación (envase). Es el único sitio de CIMA que da el `dcp`: la
     * descripción clínica de producto («Ramipril 10 mg comprimido»), cuyo `id` es el código que
     * admite `medicamentos?vmp=`. Comprobado el 25/12/2026 en 207 de 207 medicamentos.
     * @param {string} cn - Código nacional
     */
    async getPresentacion(cn, options = {}) {
        return this._request(`/presentacion/${encodeURIComponent(cn)}`, options);
    }

    /**
     * Buscar equivalencias por principio activo
     * @param {Object} params - {practiv1, dosis, forma}
     */
    async getVMPP(params) {
        const queryParams = new URLSearchParams(params);
        return this._request(`/vmpp?${queryParams.toString()}`);
    }

    /**
     * Obtener equivalencias de un medicamento dado
     * @param {Object} med - Objeto medicamento con principiosActivos y dosis
     */
    async getEquivalencias(med) {
        if (!med.principiosActivos || med.principiosActivos.length === 0) {
            return { resultados: [] };
        }

        const principioActivo = med.principiosActivos[0].nombre;
        return this.getVMPP({
            practiv1: principioActivo,
            comerc: 1  // Solo comercializados
        });
    }

    // ============================================
    // PROBLEMAS DE SUMINISTRO
    // ============================================

    /**
     * Obtener todos los problemas de suministro activos.
     *
     * Hasta el 12/11/2026 era UNA petición: CIMA sirve 200 por página y declara 919 en
     * `totalFilas`, así que la pestaña Suministro enseñaba los 200 de inicio más reciente (el
     * último mes) como si fueran todos, y el índice que da fechas a la insignia salía de esas
     * mismas 200 (hallazgo 3 de la revisión de Fable). Ahora pagina contra `totalFilas`.
     *
     * Devuelve un array (los activos), con dos propiedades más: `declaradas` (el `totalFilas` de
     * CIMA, o null si no lo dio legible) y `completo`. Si una página falla, la lista vuelve con
     * lo que llegó y `completo: false`, para que la pantalla diga «N de M» y ofrezca reintentar;
     * esa lista NO se guarda en caché. Si falla la primera página, el error sube.
     *
     * TODAS LAS PÁGINAS DE LA MISMA FOTO. El Worker cachea cada URL de CIMA una hora en el edge y
     * el navegador otra hora (`max-age=3600`). La página 1 la pide cada arranque, así que solía
     * venir de otro momento que las demás: en la prueba del 12/11 salió «CIMA declara 937 y solo han
     * llegado 835» sin que fallara nada (página 1 de una foto con 937, el resto de otra con 919, y
     * las filas corridas de página). Por eso las páginas llevan un `foto=` común (tramo de 10
     * minutos): se cachean juntas. CIMA y la analítica del Worker ignoran ese parámetro. Si aun así
     * los totales no cuadran (el edge desalojó una página), se repite UNA vez con una foto propia,
     * que no puede estar en ninguna caché.
     */
    async getSuministro() {
        const cacheKey = 'suministro-activos';

        if (this._hasValidCache(cacheKey)) {
            return this.cache.get(cacheKey).data;
        }

        const tramo = Math.floor(Date.now() / CimaAPI.SUMINISTRO_FOTO_MS);
        let lectura = await this._leerSuministro(`t${tramo}`, true);
        if (!lectura.coherente) {
            console.warn('Problemas de suministro: páginas de fotos distintas; se repite sin caché');
            lectura = await this._leerSuministro(`u${Date.now()}`, false);
        }
        let { filas, declaradas, completo } = lectura;

        // Sin duplicados por CN: si CIMA mueve una fila de página entre dos peticiones, no se cuenta dos veces.
        const vistos = new Set();
        filas = filas.filter(p => {
            if (!p || p.cn == null) return true;
            const k = String(p.cn);
            if (vistos.has(k)) return false;
            vistos.add(k);
            return true;
        });
        if (declaradas !== null && filas.length < declaradas) completo = false;

        const activos = filas.filter(p => p && p.activo);
        activos.recibidas = filas.length;
        activos.declaradas = declaradas;
        activos.completo = completo;

        if (completo) this._setCache(cacheKey, activos);
        else console.warn(`Problemas de suministro incompletos: ${filas.length} de ${declaradas ?? '¿?'}`);
        return activos;
    }

    /**
     * Una pasada por las páginas de `/psuministro`, todas con el mismo `foto`. `coherente` es
     * false si alguna página trajo otro `totalFilas` que la primera: mezcla de fotos, no fallo.
     * @param {string} foto - marcador común de las URL (ver `getSuministro`)
     * @param {boolean} cuentaApertura - la primera página va a la analítica (solo en la 1.ª pasada)
     * @private
     */
    async _leerSuministro(foto, cuentaApertura) {
        const secundaria = { headers: { 'X-MC-Autocomplete': '1' } };
        const filasDe = data => (Array.isArray(data) ? data : (Array.isArray(data?.resultados) ? data.resultados : []));
        const first = await this._request(`/psuministro?pagina=1&foto=${foto}`, cuentaApertura ? {} : secundaria, false);
        let filas = filasDe(first);
        const declaradas = Number.isInteger(first?.totalFilas) && first.totalFilas >= 0 ? first.totalFilas : null;
        let completo = Array.isArray(first) || declaradas !== null;
        let coherente = true;

        if (declaradas !== null && declaradas > filas.length && filas.length) {
            const paginas = Math.ceil(declaradas / filas.length);
            const hasta = Math.min(paginas, CimaAPI.SUMINISTRO_MAX_PAGINAS);
            const pedidas = [];
            for (let pagina = 2; pagina <= hasta; pagina += 1) {
                // Secundarias: la apertura de Suministro cuenta UNA vez en la analítica, como antes.
                pedidas.push(this._request(`/psuministro?pagina=${pagina}&foto=${foto}`, secundaria, false));
            }
            const resto = await Promise.allSettled(pedidas);
            for (const r of resto) {
                if (r.status !== 'fulfilled') { completo = false; continue; }
                if (r.value?.totalFilas !== declaradas) { completo = false; coherente = false; }
                filas = filas.concat(filasDe(r.value));
            }
            if (paginas > hasta) completo = false;
        }
        return { filas, declaradas, completo, coherente };
    }

    /**
     * Verificar si un medicamento tiene problema de suministro
     * @param {string} cn - Código Nacional
     */
    async checkSuministro(cn) {
        try {
            const data = await this._request(`/psuministro/${cn}`);
            return data && data.activo ? data : null;
        } catch {
            return null;
        }
    }

    /**
     * Indice de problemas de suministro activos.
     * Devuelve un Map por CN (lookup principal) y dos índices secundarios:
     *   - byNregistro: cuando el item trae nregistro (no garantizado por AEMPS).
     *   - byName: por nombre comercial normalizado (sin acentos, sin formato
     *     después de la última coma — útil para cruzar resultados de búsqueda
     *     que no traen presentaciones[].cn).
     * Una sola petición por sesión, cacheada.
     * @returns {Promise<Map<string, object>>}
     */
    async getSuministroIndex() {
        const cacheKey = 'suministro-index';
        if (this._hasValidCache(cacheKey)) {
            return this.cache.get(cacheKey).data;
        }
        const activos = await this.getSuministro();
        const idx = new Map();
        const byNregistro = new Map();
        const byName = new Map();
        const normalize = (name) => {
            if (!name) return '';
            let n = String(name).toLowerCase();
            const comma = n.indexOf(',');
            if (comma > 0) n = n.slice(0, comma);
            n = n.normalize('NFD').replace(/[̀-ͯ]/g, '');
            return n.replace(/\s+/g, ' ').trim();
        };
        for (const item of activos) {
            if (!item) continue;
            if (item.cn) idx.set(String(item.cn), item);
            if (item.nregistro) {
                const k = String(item.nregistro);
                if (!byNregistro.has(k)) byNregistro.set(k, []);
                byNregistro.get(k).push(item);
            }
            const nameKey = normalize(item.nombre);
            if (nameKey) {
                if (!byName.has(nameKey)) byName.set(nameKey, []);
                byName.get(nameKey).push(item);
            }
        }
        idx.byNregistro = byNregistro;
        idx.byName = byName;
        idx.normalizeName = normalize;
        // Un índice hecho con una lista a medias no se guarda: el siguiente que lo pida reintenta.
        idx.completo = activos.completo !== false;
        if (idx.completo) this._setCache(cacheKey, idx);
        return idx;
    }

    // ============================================
    // NOTAS DE SEGURIDAD Y ALERTAS
    // ============================================

    /**
     * Obtener notas de seguridad de un medicamento
     * @param {string} nregistro 
     */
    async getNotas(nregistro) {
        return this._request(`/notas?nregistro=${nregistro}`);
    }

    /**
     * Obtener registro de cambios desde una fecha
     * @param {string} fecha - Formato: dd/mm/yyyy
     */
    async getRegistroCambios(fecha) {
        if (!fecha) {
            // Por defecto, últimos 7 días
            const now = new Date();
            const lastWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
            fecha = `${lastWeek.getDate()}/${lastWeek.getMonth() + 1}/${lastWeek.getFullYear()}`;
        }
        return this._request(`/registroCambios?fecha=${fecha}`, {}, false);
    }


    // ============================================
    // REEC - REGISTRO ESPAÑOL DE ESTUDIOS CLÍNICOS
    // ============================================

    /**
     * Busca estudios publicados en REec por texto libre.
     * Pasa por el Worker para evitar CORS y normalizar conteo/listado mínimo.
     * @param {string} query - Término de búsqueda (principio activo, indicación, intervención...)
     * @param {Object} options - Filtros REec opcionales: estado, resultados, enfermedadrara, bni...
     */
    async searchReecStudies(query, options = {}) {
        const term = String(query || '').replace(/\s+/g, ' ').trim();
        if (term.length < 2 || !this.cloudflareProxy) return null;

        const queryParams = new URLSearchParams({ q: term });
        ['estado', 'resultados', 'enfermedadrara', 'bni', 'promotor', 'eudract', 'protocolo', 'fechadesde', 'fechahasta']
            .forEach(key => {
                const value = options[key];
                if (value !== undefined && value !== null && value !== '') {
                    queryParams.append(key, value);
                }
            });

        const endpoint = `/reec/search?${queryParams.toString()}`;
        const cacheKey = `reec:${endpoint}`;
        if (this._hasValidCache(cacheKey)) {
            return this.cache.get(cacheKey).data;
        }

        try {
            const response = await fetch(`${this.cloudflareProxy}${endpoint}`, {
                headers: {
                    'Accept': 'application/json',
                    ...(window._mcCurrentView ? { 'X-MC-View': window._mcCurrentView } : {}),
                    ...(window._mcSource ? { 'X-MC-Source': window._mcSource } : {}),
                    ...(options.autocomplete ? { 'X-MC-Autocomplete': '1' } : {}),
                }
            });
            if (!response.ok) throw new Error(`REec Error: ${response.status}`);
            const data = await response.json();
            this._setCache(cacheKey, data);
            return data;
        } catch (error) {
            console.warn('⚠️ REec no disponible:', error.message);
            return null;
        }
    }

    /**
     * Conteo y desglose de ClinicalTrials.gov (registro de EEUU, NIH/FDA).
     * Pasa por el Worker porque la API v2 no manda cabeceras CORS (verificado 2026-08-17),
     * igual que REec. El Worker devuelve { ok, count, desglose, publicUrl, desgloseOmitido }.
     * @param {string} query - término, en inglés simple (el canónico del panel de evidencia)
     */
    async searchCtgovStudies(query, options = {}) {
        const term = String(query || '').replace(/\s+/g, ' ').trim();
        if (term.length < 2 || !this.cloudflareProxy) return null;

        const params = new URLSearchParams({ q: term });
        // `pais` viaja como nombre en inglés («Spain»): es lo que acepta la API del registro.
        if (options.pais) params.set('pais', options.pais);
        if (options.reclutando) params.set('reclutando', '1');
        const endpoint = `/ctgov/search?${params.toString()}`;
        const cacheKey = `ctgov:${endpoint}`;
        if (this._hasValidCache(cacheKey)) {
            return this.cache.get(cacheKey).data;
        }

        try {
            const response = await fetch(`${this.cloudflareProxy}${endpoint}`, {
                headers: {
                    'Accept': 'application/json',
                    ...(window._mcCurrentView ? { 'X-MC-View': window._mcCurrentView } : {}),
                    ...(window._mcSource ? { 'X-MC-Source': window._mcSource } : {}),
                    ...(options.autocomplete ? { 'X-MC-Autocomplete': '1' } : {}),
                }
            });
            if (!response.ok) throw new Error(`ClinicalTrials.gov Error: ${response.status}`);
            const data = await response.json();
            this._setCache(cacheKey, data);
            return data;
        } catch (error) {
            console.warn('⚠️ ClinicalTrials.gov no disponible:', error.message);
            return null;
        }
    }


    // ============================================
    // MAESTROS / CATÁLOGOS
    // ============================================

    /**
     * Obtener catálogo de maestros
     * @param {number} maestra - 1=Principios Activos, 3=Formas, 4=Vías, 6=Labs, 7=ATC
     * @param {string} nombre - Filtro por nombre (opcional)
     */
    async getMaestra(maestra, nombre = '') {
        const params = new URLSearchParams({ maestra });
        if (nombre) params.append('nombre', nombre);
        return this._request(`/maestras?${params.toString()}`);
    }

    // ============================================
    // CACHE HELPERS
    // ============================================

    // ============================================
    // FARMACOGENÓMICA (Nomenclátor AEMPS vía Worker + KV)
    // ============================================
    /**
     * Índice ligero de nregistros con biomarcador farmacogenómico.
     * Cacheado 24h en localStorage. Una sola request al cargar la app.
     * Devuelve Set<string> de nregistros (lookup O(1) para pintar badges).
     * Degrada silencioso si el endpoint falla.
     */
    async getPgxIndexLight() {
        const KEY = 'medcheck_pgx_index_v1';
        const TTL_MS = 24 * 3600 * 1000;
        try {
            const cached = JSON.parse(localStorage.getItem(KEY) || 'null');
            if (cached && (Date.now() - cached.t) < TTL_MS && Array.isArray(cached.nregistros)) {
                return { set: new Set(cached.nregistros), meta: cached.meta || null };
            }
        } catch (_) { /* ignorar parseo corrupto */ }
        try {
            const r = await fetch(`${this.cloudflareProxy}/pharmacogenomics/index-light`);
            if (!r.ok) return null;
            const data = await r.json();
            const nregistros = Array.isArray(data.nregistros) ? data.nregistros : [];
            const meta = data._meta || null;
            try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), nregistros, meta })); } catch (_) {}
            return { set: new Set(nregistros), meta };
        } catch (_) {
            return null;
        }
    }
    /**
     * Detalle de biomarcadores de un medicamento concreto.
     * Lazy: solo se llama cuando el usuario abre la pestaña PGx del modal.
     * Devuelve { found: bool, biom: [...], n, atc, ... } o null si falla.
     */
    async getPgxByNregistro(nregistro) {
        try {
            const r = await fetch(`${this.cloudflareProxy}/pharmacogenomics/by-register/${nregistro}`);
            if (!r.ok && r.status !== 404) return null;
            return await r.json();
        } catch (_) {
            return null;
        }
    }
    /**
     * Árbol de utilización observada ATC1–ATC5 (consumo en recetas del SNS, Min. de Sanidad).
     *
     * UNA sola petición para todo. 1.575 nodos pesan ~41 KB gzip: menos de lo que costaría ir
     * pidiendo nodo a nodo mientras el médico navega por la jerarquía, y a partir de la primera
     * carga tanto la ficha del medicamento como todo el descenso por el árbol se resuelven en
     * local, sin volver a la red.
     *
     * Lazy de verdad: no se llama hasta que se abre la pestaña «Utilización» o el panel de
     * navegación ATC. Si el médico nunca usa la función, son cero bytes.
     *
     * Efecto colateral que conviene conocer: al servirse entero, el Worker deja de saber qué código
     * concreto se consulta. Se pierde esa analítica y se gana superficie de datos menor, que es la
     * dirección correcta para una herramienta clínica.
     *
     * Devuelve `{ meta, nodos }` o `null`. Nunca lanza: la capa es secundaria y no puede tumbar la
     * ficha del medicamento.
     */
    async getUtilizacionArbol() {
        // CONTRATO DE LECTURA: los campos del nodo que este cliente usa. La clave del caché se
        // deriva de aquí, así que añadir o quitar uno invalida solo los cachés guardados por
        // versiones anteriores.
        //
        // Sin esto, un cliente nuevo puede pasarse días leyendo un árbol viejo de `localStorage`.
        // Es lo que pasó al publicar el reparto por envases (03/09/2026): el ETL ya emitía
        // `he`/`mag`, el JS desplegado ya sabía leerlos, y la pantalla seguía diciendo «este
        // grupo no tiene reparto publicado» porque el árbol del navegador era de antes. El modo
        // de fallo es el peor: todo parece desplegado y correcto, y un Ctrl+F5 no lo arregla
        // porque recarga los assets y no toca `localStorage`.
        const CAMPOS_NODO = ['n', 'niv', 'dhd', 'env', 'z', 'p', 'den', 'sin_ddd', 'h', 'he', 'mag'];
        // Huella corta y determinista del contrato (djb2). No es criptografía: solo tiene que
        // cambiar cuando cambie la lista.
        const huella = CAMPOS_NODO.join(',').split('')
            .reduce((h, c) => ((h * 33) ^ c.charCodeAt(0)) >>> 0, 5381).toString(36);
        const KEY = `medcheck_util_arbol_${huella}`;
        // 24 h y no 7 días: desde que el ETL se dispara también al cambiar su código, el árbol
        // puede regenerarse cualquier día. Una semana de caché eran hasta siete días sirviendo
        // un dato que ya no era el publicado. Son 41 KB comprimidos una vez al día.
        const TTL_MS = 24 * 3600 * 1000;
        if (this._utilArbol) return this._utilArbol;
        if (this._utilArbolPromesa) return this._utilArbolPromesa;

        // Los cachés de contratos anteriores se borran: 41 KB por versión abandonada en el
        // almacenamiento del navegador no los reclama nadie.
        try {
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && k.startsWith('medcheck_util_arbol') && k !== KEY) localStorage.removeItem(k);
            }
        } catch (_) {}

        try {
            const cached = JSON.parse(localStorage.getItem(KEY) || 'null');
            if (cached && (Date.now() - cached.t) < TTL_MS && cached.d?.nodos) {
                this._utilArbol = cached.d;
                return this._utilArbol;
            }
        } catch (_) {}

        // Una promesa compartida: si la ficha y el panel de navegación piden a la vez, una sola
        // petición sale a la red.
        this._utilArbolPromesa = (async () => {
            try {
                const r = await fetch(`${this.cloudflareProxy}/utilizacion/tree`);
                if (!r.ok) return null;
                const data = await r.json();
                if (!data?.nodos) return null;
                try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), d: data })); } catch (_) {}
                this._utilArbol = data;
                return data;
            } catch (_) {
                return null;
            } finally {
                this._utilArbolPromesa = null;
            }
        })();
        return this._utilArbolPromesa;
    }

    /**
     * Un nodo del árbol con lo que la UI necesita: su cifra, el reparto de su padre (dónde encaja
     * entre sus hermanos) y su propio desglose (en qué se descompone). Todo resuelto en local.
     */
    async getUtilizacionNodo(atc) {
        if (!atc) return null;
        const code = String(atc).toUpperCase();
        const arbol = await this.getUtilizacionArbol();
        if (!arbol) return null;

        const nodo = arbol.nodos[code];
        const base = { atc: code, ...arbol.meta };

        // Un reparto declara SIEMPRE su magnitud. Uno de dosis y uno de envases no se leen en la
        // misma escala, así que el ETL los escribe en claves excluyentes —`h` y `he`— y aquí
        // solo se lee la que exista. Ver `construirArbol` para las cinco puertas.
        const reparto = (cod) => {
            const n = arbol.nodos[cod];
            if (!n) return null;
            const comun = { atc: cod, nombre: n.n, nivel: n.niv };

            if (typeof n.dhd === 'number' && n.dhd > 0 && n.den !== 'nulo' && n.h?.length) {
                return {
                    ...comun,
                    magnitud: 'dhd',
                    total: n.dhd,
                    dhd: n.dhd,
                    denominador: n.den,
                    sin_ddd: (n.sin_ddd || []).map(k => ({
                        atc: k, nombre: arbol.nodos[k]?.n ?? null, envases_miles: arbol.nodos[k]?.env ?? null,
                    })),
                    miembros: n.h.map(k => ({
                        atc: k,
                        nombre: arbol.nodos[k]?.n ?? null,
                        nivel: arbol.nodos[k]?.niv ?? null,
                        dhd: arbol.nodos[k]?.dhd ?? null,
                        dhd_cero_redondeado: arbol.nodos[k]?.z === 1,
                        envases_miles: arbol.nodos[k]?.env ?? null,
                        cuota: arbol.nodos[k]?.dhd != null ? arbol.nodos[k].dhd / n.dhd : null,
                    })),
                };
            }

            if (n.mag === 'env' && n.he?.length && n.env > 0) {
                const total = n.he.reduce((s, k) => s + (arbol.nodos[k]?.env || 0), 0);
                return {
                    ...comun,
                    magnitud: 'envases',
                    total,
                    dhd: null,
                    envases_miles: total,
                    denominador: 'completo',
                    sin_ddd: [],
                    miembros: n.he.map(k => ({
                        atc: k,
                        nombre: arbol.nodos[k]?.n ?? null,
                        nivel: arbol.nodos[k]?.niv ?? null,
                        dhd: null,
                        dhd_cero_redondeado: false,
                        envases_miles: arbol.nodos[k]?.env ?? null,
                        cuota: total > 0 ? (arbol.nodos[k]?.env || 0) / total : null,
                    })),
                };
            }
            return null;
        };

        // Un código ausente casi nunca deja huérfano a su grupo: J01CA08 (pivmecilinam, no
        // financiado) no está, pero J01CA sí, con amoxicilina y ampicilina. Se devuelve el primer
        // antepasado que exista para que la ficha enseñe lo que la fuente SÍ ve, en vez de un
        // hueco sin contexto. Longitudes ATC: 7 → 5 → 4 → 3 → 1.
        if (!nodo) {
            const ancestro = [5, 4, 3, 1].map(n => code.slice(0, n))
                .find(c => c.length < code.length && arbol.nodos[c]) ?? null;
            return { ...base, found: false, padre: ancestro, grupo: ancestro ? reparto(ancestro) : null };
        }

        return {
            ...base,
            found: true,
            sustancia: nodo.n ?? null,
            nivel: nodo.niv,
            dhd: nodo.dhd ?? null,
            dhd_cero_redondeado: nodo.z === 1,
            envases_miles: nodo.env ?? null,
            // Lo que consta es que la celda viene vacía; el MOTIVO no consta en ninguna parte.
            // Se llamaba `sin_ddd_asignada` y la ficha afirmaba «la OMS no ha asignado DDD»,
            // que es una inferencia nuestra a partir de una ausencia. Medido el 05/09/2026
            // sobre la fuente real: de los 224 códigos ATC5 sin DHD, 207 tienen envases
            // facturados y 88 de esos no son tópicos ni oftálmicos ni vitaminas —entre ellos
            // `J01EE01` sulfametoxazol/trimetoprima, con 685.390 envases y DDD conocida en el
            // índice de la OMS—. La afirmación no solo no estaba verificada: en algunos casos
            // es falsa. Aquí se dice la ausencia, no la causa.
            sin_dhd_publicada: nodo.dhd === null || nodo.dhd === undefined,
            padre: nodo.p ?? null,
            grupo: nodo.p ? reparto(nodo.p) : null,
            desglose: reparto(code),
        };
    }

    /**
     * Lista compacta de todos los medicamentos con biomarcador (sin descripción larga).
     * Para la vista de navegación Farmacogenómica. ~50 KB gzip.
     * Cache en localStorage 24h con la fecha del Nomenclátor como sello.
     * Devuelve { items: [{nreg, n, atc, biom: [{biomarcador, genotipo, clase, secciones_ft, cartera_sns}]}], meta }
     */
    async getPgxAll() {
        // v2 (2026-10-08): el dato de KV se republicó con las entidades XML decodificadas
        // («c.521T&gt;C» → «c.521T>C»). Con la clave anterior, quien hubiera abierto la vista PGx
        // en las últimas 24 h seguía viendo los `&gt;` y el buscador no encontraba las variantes.
        const KEY = 'medcheck_pgx_all_v2';
        const TTL_MS = 24 * 3600 * 1000;
        // La v1 ocupa ~1,2 MB del cupo de localStorage (~5 MB): no dejarla huérfana.
        try { localStorage.removeItem('medcheck_pgx_all_v1'); } catch (_) {}
        try {
            const cached = JSON.parse(localStorage.getItem(KEY) || 'null');
            if (cached && (Date.now() - cached.t) < TTL_MS && Array.isArray(cached.items)) {
                return { items: cached.items, meta: cached.meta || null };
            }
        } catch (_) {}
        try {
            const r = await fetch(`${this.cloudflareProxy}/pharmacogenomics/all`);
            if (!r.ok) return null;
            const data = await r.json();
            const items = Array.isArray(data.items) ? data.items : [];
            const meta = data._meta || null;
            try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), items, meta })); } catch (_) {}
            return { items, meta };
        } catch (_) {
            return null;
        }
    }
    _hasValidCache(key) {
        if (!this.cache.has(key)) return false;
        const entry = this.cache.get(key);
        return (Date.now() - entry.timestamp) < this.CACHE_DURATION;
    }

    _setCache(key, data) {
        this.cache.set(key, { data, timestamp: Date.now() });
    }

    clearCache() {
        this.cache.clear();
        console.log('🗑️ Cache limpiado');
    }
}

// Crear instancia global
window.cimaAPI = new CimaAPI();
