class GlassRefractionEffect {
    constructor() {
        this.canvas = document.getElementById('glassCanvas');
        // アンチエイリアシングを有効にしてコンテキストを取得
        this.gl = this.canvas.getContext('webgl2', { antialias: true, alpha: true }) ||
                  this.canvas.getContext('webgl', { antialias: true, alpha: true });

        if (!this.gl) {
            console.error('WebGL not supported');
            return;
        }

        // パラメータ
        this.params = {
            refractionStrength: 1.0,
            glassSmoothness: 0.5,
            chromaticAberration: 0.005,
            glassThickness: 1.0,
            backgroundPattern: 'grid',
            mouseX: 0.5,
            mouseY: 0.5,
            bumpMapStrength: 2.0,
            useBumpMap: false,
            fresnelStrength: 0.3
        };

        // バンプマップ関連
        this.bumpMapTexture = null;
        this.hasBumpMap = false;

        this.initShaders();
        this.initGeometry();
        this.initTextures();
        this.setupEventListeners();
        this.animate();
    }

    // バーテックスシェーダー
    getVertexShaderSource() {
        return `
            attribute vec2 a_position;
            attribute vec2 a_texCoord;

            varying vec2 v_texCoord;

            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
                v_texCoord = a_texCoord;
            }
        `;
    }

    // フラグメントシェーダー - ガラス屈折効果の核心
    getFragmentShaderSource() {
        return `
            precision highp float;

            uniform float u_time;
            uniform vec2 u_resolution;
            uniform vec2 u_mouse;
            uniform float u_refractionStrength;
            uniform float u_glassSmoothness;
            uniform float u_chromaticAberration;
            uniform float u_glassThickness;
            uniform int u_backgroundPattern;
            uniform sampler2D u_bumpMap;
            uniform float u_bumpMapStrength;
            uniform bool u_useBumpMap;
            uniform float u_fresnelStrength;
            uniform vec2 u_lightPosition;

            varying vec2 v_texCoord;

            // ノイズ関数
            float random(vec2 st) {
                return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123);
            }

                        float noise(vec2 st) {
                vec2 i = floor(st);
                vec2 f = fract(st);

                float a = random(i);
                float b = random(i + vec2(1.0, 0.0));
                float c = random(i + vec2(0.0, 1.0));
                float d = random(i + vec2(1.0, 1.0));

                // より滑らかな補間（quintic interpolation）
                vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

                return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
            }

            // フラクタルノイズ（複数オクターブの重ね合わせ）
            float fractalNoise(vec2 st) {
                float value = 0.0;
                float amplitude = 0.5;
                float frequency = 1.0;

                for (int i = 0; i < 4; i++) {
                    value += amplitude * noise(st * frequency);
                    amplitude *= 0.5;
                    frequency *= 2.0;
                }

                return value;
            }

                        // 背景パターン生成
            vec3 generateBackground(vec2 uv) {
                vec3 color = vec3(0.5, 0.7, 0.9); // デフォルト色（明るい青）

                if (u_backgroundPattern == 0) { // grid
                    float grid = step(0.95, mod(uv.x * 40.0, 1.0)) + step(0.95, mod(uv.y * 40.0, 1.0));
                    color = mix(vec3(0.3, 0.5, 0.8), vec3(0.9, 0.9, 1.0), grid);
                } else if (u_backgroundPattern == 1) { // circles
                    vec2 center = vec2(0.5);
                    float dist = distance(uv, center);
                    float circles = sin(dist * 60.0 - u_time * 2.0) * 0.5 + 0.5;
                    color = mix(vec3(0.4, 0.6, 0.9), vec3(1.0, 0.8, 0.4), circles);
                } else if (u_backgroundPattern == 2) { // waves
                    float waves = sin(uv.x * 30.0 + u_time) * sin(uv.y * 20.0 + u_time * 0.5);
                    color = mix(vec3(0.3, 0.7, 0.5), vec3(0.8, 1.0, 0.6), waves * 0.5 + 0.5);
                } else if (u_backgroundPattern == 3) { // checkerboard
                    float checker = step(1.0, mod(floor(uv.x * 32.0) + floor(uv.y * 32.0), 2.0));
                    color = mix(vec3(0.4, 0.4, 0.4), vec3(0.8, 0.8, 0.8), checker);
                }

                return color;
            }

                                    // ガラス表面の法線計算（バンプマップ優先）
            vec2 getGlassNormal(vec2 uv) {
                vec2 finalNormal = vec2(0.0);

                                                if (u_useBumpMap) {
                    // バンプマップからの法線計算（マウス効果付き）
                    float eps = 3.0 / 512.0; // より大きなepsilonで滑らかに

                    // Y座標を反転して上下反転を修正
                    vec2 correctedUV = vec2(uv.x, 1.0 - uv.y);

                    // マウス位置による動的効果
                    vec2 mouseEffect = (u_mouse - uv) * 0.05; // バンプマップにも適用
                    float mouseDistance = distance(uv, u_mouse);
                    float mouseInfluence = exp(-mouseDistance * 3.0); // マウス周辺で強い効果

                    // 時間による波紋効果
                    float timeWave = sin(mouseDistance * 20.0 - u_time * 3.0) * 0.5 + 0.5;
                    vec2 animatedOffset = mouseEffect * mouseInfluence * timeWave * 0.02;

                    // アニメーション効果を適用したUV座標
                    vec2 animatedUV = correctedUV + animatedOffset;

                    // 複数点をサンプリングして平均化（ノイズ軽減）
                    float heightCenter = texture2D(u_bumpMap, animatedUV).r;
                    float heightRight = texture2D(u_bumpMap, animatedUV + vec2(eps, 0.0)).r;
                    float heightLeft = texture2D(u_bumpMap, animatedUV + vec2(-eps, 0.0)).r;
                    float heightUp = texture2D(u_bumpMap, animatedUV + vec2(0.0, eps)).r;
                    float heightDown = texture2D(u_bumpMap, animatedUV + vec2(0.0, -eps)).r;

                    // 中央差分法でより滑らかな法線計算
                    vec2 bumpNormal = vec2(
                        (heightRight - heightLeft) / (2.0 * eps),
                        (heightUp - heightDown) / (2.0 * eps)
                    ) * u_bumpMapStrength * 0.01; // 非常に控えめな強度

                    // マウス周辺でのさらなる効果
                    bumpNormal += mouseEffect * mouseInfluence * 0.1;

                    finalNormal = bumpNormal;
                } else {
                    // バンプマップが無い場合のみプロシージャルノイズを使用
                                        float scale = 5.0 + u_glassSmoothness * 10.0;
                    vec2 mouseEffect = (u_mouse - uv) * 0.1;

                    float n1 = fractalNoise((uv + mouseEffect) * scale + u_time * 0.1);

                    float eps = 0.005; // より小さなepsilonで滑らかに
                    float nx = (fractalNoise((uv + vec2(eps, 0.0) + mouseEffect) * scale) - n1) / eps;
                    float ny = (fractalNoise((uv + vec2(0.0, eps) + mouseEffect) * scale) - n1) / eps;

                    finalNormal = vec2(nx, ny) * (1.0 - u_glassSmoothness);
                }

                // 法線が極端に小さい場合はデフォルト値を使用
                if (length(finalNormal) < 0.001) {
                    finalNormal = vec2(0.0, 0.0);
                }
                return finalNormal;
            }

            // スネルの法則による屈折計算
            vec2 refract2D(vec2 incident, vec2 normal, float eta) {
                float NdotI = dot(normal, incident);
                float k = 1.0 - eta * eta * (1.0 - NdotI * NdotI);

                if (k < 0.0) {
                    // 全反射
                    return reflect(incident, normal);
                } else {
                    return eta * incident - (eta * NdotI + sqrt(k)) * normal;
                }
            }

            void main() {
                vec2 uv = v_texCoord;

                                                // ガラス表面の法線を取得
                vec2 normal = getGlassNormal(uv);

                // 平らなガラスの場合、視線は垂直（平行光線）
                vec2 viewDir = vec2(0.0, 1.0); // Z軸方向（画面に垂直）

                // 屈折による座標オフセット
                vec2 offset = vec2(0.0);

                                // 法線が存在する場合のみ屈折計算を行う
                if (length(normal) > 0.001) {
                    // 平らなガラスの屈折計算
                    // 法線を単純にXY平面でのオフセットとして使用
                    float offsetScale = u_useBumpMap ? 0.02 : 0.1;

                    // バンプマップ使用時のマウス効果による動的強度変化
                    if (u_useBumpMap) {
                        float mouseDistance = distance(uv, u_mouse);
                        float mouseInfluence = exp(-mouseDistance * 2.0);
                        float dynamicScale = 1.0 + mouseInfluence * sin(u_time * 2.0) * 0.5;
                        offsetScale *= dynamicScale;
                    }

                    offset = normal * u_refractionStrength * u_glassThickness * offsetScale;
                }

                                                // 基本的な屈折サンプリング
                vec2 sampledUV = uv + offset;

                // 座標が範囲外の場合は元の座標を使用（黒化を防ぐ）
                if (sampledUV.x < 0.0 || sampledUV.x > 1.0 || sampledUV.y < 0.0 || sampledUV.y > 1.0) {
                    sampledUV = uv;
                }

                vec3 finalColor = generateBackground(sampledUV);

                                // 色収差効果（より明確に、マウス効果付き）
                if (u_chromaticAberration > 0.001) {
                    // バンプマップ使用時のマウス効果による色収差の動的変化
                    float chromaticScale = 10.0;
                    if (u_useBumpMap) {
                        float mouseDistance = distance(uv, u_mouse);
                        float mouseInfluence = exp(-mouseDistance * 1.5);
                        float dynamicChromaticScale = 1.0 + mouseInfluence * sin(u_time * 1.5) * 0.3;
                        chromaticScale *= dynamicChromaticScale;
                    }

                    // 色収差用のオフセット（屈折オフセットとは独立）
                    vec2 chromaticOffsetR = offset * (1.0 + u_chromaticAberration * chromaticScale);
                    vec2 chromaticOffsetB = offset * (1.0 - u_chromaticAberration * chromaticScale);

                    vec2 sampledUVR = uv + chromaticOffsetR;
                    vec2 sampledUVB = uv + chromaticOffsetB;

                    // 範囲外チェック
                    if (sampledUVR.x < 0.0 || sampledUVR.x > 1.0 || sampledUVR.y < 0.0 || sampledUVR.y > 1.0) {
                        sampledUVR = uv;
                    }
                    if (sampledUVB.x < 0.0 || sampledUVB.x > 1.0 || sampledUVB.y < 0.0 || sampledUVB.y > 1.0) {
                        sampledUVB = uv;
                    }

                    vec3 colorR = generateBackground(sampledUVR);
                    vec3 colorB = generateBackground(sampledUVB);

                    // 色収差を適用（Rチャネルは赤寄り、Bチャネルは青寄り）
                    finalColor.r = colorR.r;
                    finalColor.b = colorB.b;
                }

                                                                                // フレネル反射（光源位置を考慮）
                float fresnel = 0.04; // ガラスの基本反射率約4%
                vec3 reflectionColor = vec3(0.95, 0.98, 1.0); // 薄い青白い反射

                // 光源方向（左上から来る光）
                vec2 lightDir = normalize(u_lightPosition - uv);

                // 表面の傾きによるフレネル効果の変化
                if (length(normal) > 0.001) {
                    // 法線を3Dベクトルとして扱う（Z成分を追加）
                    vec3 normal3D = normalize(vec3(normal, 1.0));
                    vec3 lightDir3D = normalize(vec3(lightDir, 1.0));

                    // 光源と法線の角度によるフレネル効果
                    float NdotL = max(0.0, dot(normal3D, lightDir3D));

                    // 表面が光源方向を向いている場合により強い反射
                    float normalAngle = length(normal);
                    fresnel = 0.04 + normalAngle * 0.3 * NdotL; // 光源角度も考慮
                    fresnel = clamp(fresnel, 0.04, 0.9); // 4%〜90%の範囲

                    // 光源に近い部分ほど明るい反射
                    float lightDistance = distance(uv, u_lightPosition);
                    float lightFalloff = 1.0 / (1.0 + lightDistance * 2.0);
                    reflectionColor = mix(vec3(0.7, 0.8, 0.9), vec3(1.0, 1.0, 1.0), lightFalloff);
                }

                // 最終的な色をブレンド
                finalColor = mix(finalColor, reflectionColor, fresnel * u_fresnelStrength);

                // ガラスの厚み効果を無効化（色の暗化を防ぐ）
                // finalColor *= 1.0; // 色をそのまま保持

                gl_FragColor = vec4(finalColor, 1.0);
            }
        `;
    }

    initShaders() {
        const vertexShader = this.createShader(this.gl.VERTEX_SHADER, this.getVertexShaderSource());
        const fragmentShader = this.createShader(this.gl.FRAGMENT_SHADER, this.getFragmentShaderSource());

        this.program = this.createProgram(vertexShader, fragmentShader);
        this.gl.useProgram(this.program);

        // 属性とユニフォームの取得
        this.locations = {
            attributes: {
                position: this.gl.getAttribLocation(this.program, 'a_position'),
                texCoord: this.gl.getAttribLocation(this.program, 'a_texCoord')
            },
            uniforms: {
                time: this.gl.getUniformLocation(this.program, 'u_time'),
                resolution: this.gl.getUniformLocation(this.program, 'u_resolution'),
                mouse: this.gl.getUniformLocation(this.program, 'u_mouse'),
                refractionStrength: this.gl.getUniformLocation(this.program, 'u_refractionStrength'),
                glassSmoothness: this.gl.getUniformLocation(this.program, 'u_glassSmoothness'),
                chromaticAberration: this.gl.getUniformLocation(this.program, 'u_chromaticAberration'),
                glassThickness: this.gl.getUniformLocation(this.program, 'u_glassThickness'),
                backgroundPattern: this.gl.getUniformLocation(this.program, 'u_backgroundPattern'),
                bumpMap: this.gl.getUniformLocation(this.program, 'u_bumpMap'),
                bumpMapStrength: this.gl.getUniformLocation(this.program, 'u_bumpMapStrength'),
                useBumpMap: this.gl.getUniformLocation(this.program, 'u_useBumpMap'),
                fresnelStrength: this.gl.getUniformLocation(this.program, 'u_fresnelStrength'),
                lightPosition: this.gl.getUniformLocation(this.program, 'u_lightPosition')
            }
        };
    }

    createShader(type, source) {
        const shader = this.gl.createShader(type);
        this.gl.shaderSource(shader, source);
        this.gl.compileShader(shader);

        if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
            console.error('Shader compilation error:', this.gl.getShaderInfoLog(shader));
            this.gl.deleteShader(shader);
            return null;
        }

        return shader;
    }

    createProgram(vertexShader, fragmentShader) {
        const program = this.gl.createProgram();
        this.gl.attachShader(program, vertexShader);
        this.gl.attachShader(program, fragmentShader);
        this.gl.linkProgram(program);

        if (!this.gl.getProgramParameter(program, this.gl.LINK_STATUS)) {
            console.error('Program linking error:', this.gl.getProgramInfoLog(program));
            this.gl.deleteProgram(program);
            return null;
        }

        return program;
    }

    initGeometry() {
        // フルスクリーン四角形
        const vertices = new Float32Array([
            -1, -1,  0, 0,
             1, -1,  1, 0,
            -1,  1,  0, 1,
             1,  1,  1, 1
        ]);

        this.buffer = this.gl.createBuffer();
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, vertices, this.gl.STATIC_DRAW);

        // 属性の設定
        this.gl.enableVertexAttribArray(this.locations.attributes.position);
        this.gl.vertexAttribPointer(this.locations.attributes.position, 2, this.gl.FLOAT, false, 16, 0);

        this.gl.enableVertexAttribArray(this.locations.attributes.texCoord);
        this.gl.vertexAttribPointer(this.locations.attributes.texCoord, 2, this.gl.FLOAT, false, 16, 8);
    }

    initTextures() {
        // デフォルトのバンプマップテクスチャ（ニュートラル = 平坦）
        this.createDefaultBumpMap();
    }

        createDefaultBumpMap() {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');

        // ニュートラルなグレー（平坦な表面）
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, 256, 256);

        this.loadBumpMapFromCanvas(canvas);
    }

    loadBumpMapFromCanvas(canvas) {
        this.bumpMapTexture = this.gl.createTexture();
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.bumpMapTexture);

        this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, this.gl.RGBA, this.gl.UNSIGNED_BYTE, canvas);

        // フィルタリング設定
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);

        this.hasBumpMap = true;
    }

    loadBumpMapFromFile(file) {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');

            canvas.width = img.width;
            canvas.height = img.height;
            ctx.drawImage(img, 0, 0);

            this.loadBumpMapFromCanvas(canvas);

            // プレビュー更新
            const preview = document.getElementById('bumpPreview');
            preview.innerHTML = '';
            const previewImg = document.createElement('img');
            previewImg.src = img.src;
            preview.appendChild(previewImg);
        };
        img.src = URL.createObjectURL(file);
    }

    setupEventListeners() {
        // マウス追跡
        this.canvas.addEventListener('mousemove', (e) => {
            const rect = this.canvas.getBoundingClientRect();
            this.params.mouseX = (e.clientX - rect.left) / rect.width;
            this.params.mouseY = 1.0 - (e.clientY - rect.top) / rect.height;
        });

        // UI コントロール
        const setupSlider = (id, param, valueId) => {
            const slider = document.getElementById(id);
            const valueDisplay = document.getElementById(valueId);

            slider.addEventListener('input', (e) => {
                this.params[param] = parseFloat(e.target.value);
                valueDisplay.textContent = e.target.value;
            });
        };

                setupSlider('refractionStrength', 'refractionStrength', 'refractionValue');
        setupSlider('glassSmoothness', 'glassSmoothness', 'smoothnessValue');
        setupSlider('chromaticAberration', 'chromaticAberration', 'chromaticValue');
        setupSlider('glassThickness', 'glassThickness', 'thicknessValue');
        setupSlider('bumpMapStrength', 'bumpMapStrength', 'bumpStrengthValue');
        setupSlider('fresnelStrength', 'fresnelStrength', 'fresnelValue');

        document.getElementById('backgroundPattern').addEventListener('change', (e) => {
            this.params.backgroundPattern = e.target.selectedIndex;
        });

        // バンプマップファイル選択
        document.getElementById('bumpMapFile').addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                this.loadBumpMapFromFile(file);
            }
        });

        // バンプマップ使用切り替え
        document.getElementById('useBumpMap').addEventListener('change', (e) => {
            this.params.useBumpMap = e.target.checked;
        });
    }

    render(time) {
        this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);

        // ユニフォーム値の設定
        this.gl.uniform1f(this.locations.uniforms.time, time * 0.001);
        this.gl.uniform2f(this.locations.uniforms.resolution, this.canvas.width, this.canvas.height);
        this.gl.uniform2f(this.locations.uniforms.mouse, this.params.mouseX, this.params.mouseY);
        this.gl.uniform1f(this.locations.uniforms.refractionStrength, this.params.refractionStrength);
        this.gl.uniform1f(this.locations.uniforms.glassSmoothness, this.params.glassSmoothness);
        this.gl.uniform1f(this.locations.uniforms.chromaticAberration, this.params.chromaticAberration);
        this.gl.uniform1f(this.locations.uniforms.glassThickness, this.params.glassThickness);
        this.gl.uniform1i(this.locations.uniforms.backgroundPattern, this.params.backgroundPattern);

        // バンプマップ関連
        this.gl.uniform1f(this.locations.uniforms.bumpMapStrength, this.params.bumpMapStrength);
        this.gl.uniform1i(this.locations.uniforms.useBumpMap, this.params.useBumpMap);

        // フレネル反射
        this.gl.uniform1f(this.locations.uniforms.fresnelStrength, this.params.fresnelStrength);

        // 光源位置（左上）
        this.gl.uniform2f(this.locations.uniforms.lightPosition, 0.2, 0.8);

        if (this.hasBumpMap) {
            this.gl.activeTexture(this.gl.TEXTURE0);
            this.gl.bindTexture(this.gl.TEXTURE_2D, this.bumpMapTexture);
            this.gl.uniform1i(this.locations.uniforms.bumpMap, 0);
        }

        // 描画
        this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
    }

    animate() {
        const loop = (time) => {
            this.render(time);
            requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
    }
}

// 初期化
document.addEventListener('DOMContentLoaded', () => {
    new GlassRefractionEffect();
});

// サンプルバンプマップ生成関数
function createSampleBumpMaps() {
    return {
        // 波紋パターン
        ripple: () => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 512;
            const ctx = canvas.getContext('2d');

            const centerX = canvas.width / 2;
            const centerY = canvas.height / 2;

            for (let x = 0; x < canvas.width; x++) {
                for (let y = 0; y < canvas.height; y++) {
                    const dist = Math.sqrt((x - centerX) ** 2 + (y - centerY) ** 2);
                    const wave = Math.sin(dist * 0.1) * 127 + 128;
                    const gray = Math.max(0, Math.min(255, wave));

                    ctx.fillStyle = `rgb(${gray}, ${gray}, ${gray})`;
                    ctx.fillRect(x, y, 1, 1);
                }
            }
            return canvas;
        },

        // ランダムノイズパターン
        noise: () => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 512;
            const ctx = canvas.getContext('2d');
            const imageData = ctx.createImageData(canvas.width, canvas.height);

            for (let i = 0; i < imageData.data.length; i += 4) {
                const gray = Math.random() * 255;
                imageData.data[i] = gray;     // R
                imageData.data[i + 1] = gray; // G
                imageData.data[i + 2] = gray; // B
                imageData.data[i + 3] = 255;  // A
            }

            ctx.putImageData(imageData, 0, 0);
            return canvas;
        }
    };
}
