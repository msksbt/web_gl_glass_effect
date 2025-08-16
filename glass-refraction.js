class GlassRefractionEffect {
    constructor() {
        this.canvas = document.getElementById('glassCanvas');
        this.gl = this.canvas.getContext('webgl2') || this.canvas.getContext('webgl');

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
            mouseY: 0.5
        };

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

                vec2 u = f * f * (3.0 - 2.0 * f);

                return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
            }

            // 背景パターン生成
            vec3 generateBackground(vec2 uv) {
                vec3 color = vec3(0.0);

                if (u_backgroundPattern == 0) { // grid
                    float grid = step(0.9, mod(uv.x * 20.0, 1.0)) + step(0.9, mod(uv.y * 20.0, 1.0));
                    color = mix(vec3(0.1, 0.3, 0.6), vec3(0.9, 0.9, 1.0), grid);
                } else if (u_backgroundPattern == 1) { // circles
                    vec2 center = vec2(0.5);
                    float dist = distance(uv, center);
                    float circles = sin(dist * 30.0 - u_time * 2.0) * 0.5 + 0.5;
                    color = mix(vec3(0.2, 0.4, 0.8), vec3(1.0, 0.8, 0.4), circles);
                } else if (u_backgroundPattern == 2) { // waves
                    float waves = sin(uv.x * 15.0 + u_time) * sin(uv.y * 10.0 + u_time * 0.5);
                    color = mix(vec3(0.1, 0.5, 0.3), vec3(0.8, 1.0, 0.6), waves * 0.5 + 0.5);
                } else if (u_backgroundPattern == 3) { // checkerboard
                    float checker = step(1.0, mod(floor(uv.x * 16.0) + floor(uv.y * 16.0), 2.0));
                    color = mix(vec3(0.2, 0.2, 0.2), vec3(0.8, 0.8, 0.8), checker);
                }

                return color;
            }

            // ガラス表面の法線計算（プロシージャルノイズベース）
            vec2 getGlassNormal(vec2 uv) {
                float scale = 10.0 + u_glassSmoothness * 20.0;

                // マウス位置による動的な歪み
                vec2 mouseEffect = (u_mouse - uv) * 0.1;

                float n1 = noise((uv + mouseEffect) * scale + u_time * 0.1);
                float n2 = noise((uv + mouseEffect) * scale * 1.3 + u_time * 0.07);

                // 法線の計算（グラデーションベース）
                float eps = 0.01;
                float nx = (noise((uv + vec2(eps, 0.0) + mouseEffect) * scale) - n1) / eps;
                float ny = (noise((uv + vec2(0.0, eps) + mouseEffect) * scale) - n1) / eps;

                return normalize(vec2(nx, ny)) * (1.0 - u_glassSmoothness);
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

                // 視線ベクトル（カメラから表面への方向）
                vec2 viewDir = normalize(uv - vec2(0.5));

                // 屈折率（空気→ガラス）
                float eta = 1.0 / 1.5; // ガラスの屈折率1.5

                // 屈折ベクトル計算
                vec2 refractedDir = refract2D(viewDir, normal, eta);

                // 屈折による座標オフセット
                vec2 offset = refractedDir * u_refractionStrength * u_glassThickness * 0.1;

                // 色収差効果
                vec2 offsetR = offset * (1.0 + u_chromaticAberration);
                vec2 offsetG = offset;
                vec2 offsetB = offset * (1.0 - u_chromaticAberration);

                // 屈折した座標で背景をサンプリング
                vec3 colorR = generateBackground(uv + offsetR);
                vec3 colorG = generateBackground(uv + offsetG);
                vec3 colorB = generateBackground(uv + offsetB);

                vec3 finalColor = vec3(colorR.r, colorG.g, colorB.b);

                // フレネル反射の簡易計算
                float fresnel = pow(1.0 - abs(dot(viewDir, normal)), 3.0);
                vec3 reflectionColor = vec3(0.9, 0.95, 1.0); // 薄い青白い反射

                // 最終的な色をブレンド
                finalColor = mix(finalColor, reflectionColor, fresnel * 0.3);

                // ガラスの厚み効果（中央ほど厚い）
                float thickness = 1.0 - distance(uv, vec2(0.5)) * 2.0;
                thickness = clamp(thickness, 0.0, 1.0);
                finalColor *= 0.8 + thickness * 0.2;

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
                backgroundPattern: this.gl.getUniformLocation(this.program, 'u_backgroundPattern')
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
        // 現在はプロシージャルテクスチャを使用
        // 必要に応じて画像テクスチャを追加可能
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

        document.getElementById('backgroundPattern').addEventListener('change', (e) => {
            this.params.backgroundPattern = e.target.selectedIndex;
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
