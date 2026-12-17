
async function main() {

    // Initialise WebGPU
    if (!navigator.gpu) {
        console.error("WebGPU is not supported!");
        return;
    }

    const canvas = document.getElementById("s224222");
    const adapter = await navigator.gpu.requestAdapter();

    if (!adapter) {
        console.error("No WebGPU adapter found!");
        return;
    }

    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    const canvasFormat = navigator.gpu.getPreferredCanvasFormat();

    context.configure({
        device: device,
        format: canvasFormat,
        alphaMode: "opaque"
    });

    console.log("WebGPU initialized!");
    // Set up event listeners for pause button and height slider
    const pauseButton = document.getElementById("pauseButton");
    const heightSlider = document.getElementById("heightSlider");

    let paused = false;
    let bounceTime = 0;        // only advances while unpaused
    let previousTime = null;

    pauseButton.addEventListener("click", () => {
        paused = !paused;
        pauseButton.textContent = paused ? "Resume" : "Pause";
        heightSlider.disabled = !paused;
    });

    // Move the bounce clock to the moment that matches the chosen height
    heightSlider.addEventListener("input", () => {
        bounceTime = Math.asin(Number(heightSlider.value)) / 0.5;
    });

    // Load shader
     const shaderCode =
        await fetch("project.wgsl?v=" + Date.now(),{
            cache: "no-store"
        })
            .then(response => response.text());
        console.log("Shader loaded: ");
        console.log(shaderCode);

    const shaderModule =
        device.createShaderModule({
            code: shaderCode
        });

    // Load marble image
    const imageResponse = await fetch("xamp23.png");
    if (!imageResponse.ok) {
        throw new Error("Could not load xamp23.png");
    }

    const imageBlob = await imageResponse.blob();
    const marbleBitmap = await createImageBitmap(imageBlob);

    // Create GPU texture
    const marbleTexture = device.createTexture({
        size: [marbleBitmap.width, marbleBitmap.height],
        format: "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
    });

    // Copy image into GPU texture
    device.queue.copyExternalImageToTexture(
        { source: marbleBitmap },
        { texture: marbleTexture },
        [marbleBitmap.width, marbleBitmap.height]
    );

    // Create texture sampler
    const marbleSampler = device.createSampler({
        addressModeU: "repeat",
        addressModeV: "repeat",
        magFilter: "linear",
        minFilter: "linear"
    });

    // Ground quad vertices
    const groundVertices = new Float32Array([
        -1.5, -1, -1,   // near left
        1.5, -1, -1,   // near right
        1.5, -1, -5,   // far right
        -1.5, -1, -5    // far left
    ]);
    // Texture coordinates
    const groundTexCoords = new Float32Array([
        0, 0,
        1, 0,
        1, 1,
        0, 1
    ]);

    // Ground indices
    const groundIndices = new Uint16Array([
        0, 1, 2,
        0, 2, 3
    ]);

    // Create GPU buffers
    function createGPUBuffer(data, usage) {
        const buffer = device.createBuffer({
            size: data.byteLength,
            usage: usage,
            mappedAtCreation: true
        });

        const mapped = buffer.getMappedRange();
        new Uint8Array(mapped).set(
            new Uint8Array(
                data.buffer,
                data.byteOffset,
                data.byteLength
            )
        );

        buffer.unmap();
        return buffer;
    }

    const groundVertexBuffer = createGPUBuffer(
        groundVertices,
        GPUBufferUsage.VERTEX
    );

    const groundTexCoordBuffer = createGPUBuffer(
        groundTexCoords,
        GPUBufferUsage.VERTEX
    );

    const groundIndexBuffer = createGPUBuffer(
        groundIndices,
        GPUBufferUsage.INDEX
    );

    // Load Utah teapot OBJ file
    const drawingInfo = await readOBJFile(
        "utah_teapot.obj",
        1.0,
        false
    );

    if (!drawingInfo) {
        console.error("Could not load OBJ file!");
        return;
    }

    const vertices = drawingInfo.vertices;
    const normals = drawingInfo.normals;
    const colors = drawingInfo.colors;
    const indices = drawingInfo.indices;

    console.log("OBJ file loaded successfully!");
    console.log("Number of indices:", indices.length);

    // Normalise model coordinates
    const normalizedVertices = new Float32Array(vertices);

    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];

    for (let i = 0; i < vertices.length; i += 4) {
        for (let j = 0; j < 3; j++) {

            min[j] = Math.min(min[j], vertices[i + j]);
            max[j] = Math.max(max[j], vertices[i + j]);
        }
    }

    const center = min.map(
        (value, i) => (value + max[i]) / 2
    );

    const size = Math.max(
        max[0] - min[0],
        max[1] - min[1],
        max[2] - min[2]
    );

    if (!Number.isFinite(size) || size === 0) {
        console.error("Invalid model dimensions!");
        return;
    }

    const normalizationScale = 1.8 / size;
    for (let i = 0; i < vertices.length; i += 4) {
        for (let j = 0; j < 3; j++) {

            normalizedVertices[i + j] =
                (vertices[i + j] - center[j]) * normalizationScale;
        }
    }

    // Create teapot GPU buffers
    const vertexBuffer = createGPUBuffer(
        normalizedVertices,
        GPUBufferUsage.VERTEX
    );

    const normalBuffer = createGPUBuffer(
        normals,
        GPUBufferUsage.VERTEX
    );

    const colorBuffer = createGPUBuffer(
        colors,
        GPUBufferUsage.VERTEX
    );

    const indexBuffer = createGPUBuffer(
        indices,
        GPUBufferUsage.INDEX
    );

    console.log("GPU buffers created!");

    // Model scale
    const s0 = 0.8;
    const scaleMatrix = new Float32Array([
        s0, 0,  0,  0,
        0,  s0, 0,  0,
        0,  0,  s0, 0,
        0,  0,  0,  1
    ]);

    // Rotate teapot upright
    const a = -Math.PI / 2;
    const c = Math.cos(a);
    const s = Math.sin(a);

    const rotationMatrix = new Float32Array([
        1, 0,  0, 0,
        0, c,  s, 0,
        0, -s, c, 0,
        0, 0,  0, 1
    ]);

    // Teapot position
    const halfHeight =
        0.5 * (max[2] - min[2]) * normalizationScale * s0;

    // Camera view
    const eye = [0, 1, 2];
    const target = [0, 0, -3];

    const viewMatrix = lookAt(
        eye,
        target,
        [0, 1, 0]
    );

    // Projection matrix
    const projectionMatrix = perspective(
        65 * Math.PI / 180,
        canvas.width / canvas.height,
        0.1,
        100
    );

    const viewProjectionMatrix = multiplyMatrices(
        projectionMatrix,
        viewMatrix
    );
    const groundClipPlane = [0, -1, 0, -1];

    const reflectedViewProjectionMatrix = multiplyMatrices(
        obliqueProjection(
            projectionMatrix,
            planeToCameraSpace(groundClipPlane, viewMatrix, eye)
        ),
        viewMatrix
    );

    // Point light animation
    let lightPosition = [2, 2, -2];
    let lightAngle = 0;
    const lightSpeed = 1.0;
    let previousLightTime = 0;

    // Teapot movement animation
    let teapotPosition = [0, -1 + halfHeight, -3];

    let lightAnimationEnabled = false;
    let lightAnimationFrameId = null;

    // Camera buffer:
    // 16 floats for viewProjection
    // 16 floats for modelMatrix
    // 4 floats for lightPosition
    const cameraBuffer = device.createBuffer({
        size: 144,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });

    // Camera buffer for reflected teapot
    const reflectedCameraBuffer = device.createBuffer({
        size: 144,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });

    const testFace = { compare: "equal" };
    // Desciptions for pipelines
    const teapotDesc = {
        layout: "auto",
        vertex: {
            module: shaderModule,
            entryPoint: "vertexMain",

            buffers: [
                {
                    arrayStride: 16,
                    attributes: [{
                        shaderLocation: 0,
                        offset: 0,
                        format: "float32x4"
                    }]
                },
                {
                    arrayStride: 16,
                    attributes: [{
                        shaderLocation: 1,
                        offset: 0,
                        format: "float32x4"
                    }]
                },
                {
                    arrayStride: 16,
                    attributes: [{
                        shaderLocation: 2,
                        offset: 0,
                        format: "float32x4"
                    }]
                }
            ]
        },

        fragment: {
            module: shaderModule,
            entryPoint: "fragmentMain",
            targets: [{
                format: canvasFormat
            }]
        },

        primitive: {
            topology: "triangle-list",
            cullMode: "none"
        },

        depthStencil: {
            depthWriteEnabled: true,
            depthCompare: "less",
            format: "depth24plus-stencil8"
        }
    };
    const groundDesc = {
    layout: "auto",
        vertex: {
            module: shaderModule,
            entryPoint: "groundVertexMain",

            buffers: [
                {
                    arrayStride: 12,
                    attributes: [{
                        shaderLocation: 0,
                        offset: 0,
                        format: "float32x3"
                    }]
                },
                {
                    arrayStride: 8,
                    attributes: [{
                        shaderLocation: 1,
                        offset: 0,
                        format: "float32x2"
                    }]
                }
            ]
        },

            fragment: {
            module: shaderModule,
            entryPoint: "groundFragmentMain",

            targets: [{
                format: canvasFormat,
                blend: {
                    color: {
                        srcFactor: "src-alpha",
                        dstFactor: "one-minus-src-alpha",
                        operation: "add"
                    },
                    alpha: {
                        srcFactor: "one",
                        dstFactor: "one-minus-src-alpha",
                        operation: "add"
                    }
                }
            }]
        },

        primitive: {
            topology: "triangle-list",
            cullMode: "none"
        },

        depthStencil: {
            depthWriteEnabled: false,
            depthCompare: "less",
            format: "depth24plus-stencil8"
        }
    };
    // Create teapot render pipeline
    const pipeline = device.createRenderPipeline(teapotDesc);
    // Create ground render pipeline
    const groundPipeline = device.createRenderPipeline({
        ...groundDesc,
        depthStencil: {
            ...groundDesc.depthStencil,
            depthCompare: "always",
            stencilFront: testFace,
            stencilBack: testFace
        }
    });

    const reflectedPipeline = device.createRenderPipeline({
        ... teapotDesc,
        depthStencil: {
            ...teapotDesc.depthStencil,
            stencilFront: testFace,
            stencilBack: testFace
        }
    });

    const markFace = {
        compare: "always",   
        passOp: "replace" 
    };

    const markPipeline = device.createRenderPipeline({
        ...groundDesc,              

        fragment: {
            ...groundDesc.fragment,      
            targets: [{
                format: canvasFormat,
                writeMask: 0            
            }]
        },

        depthStencil: {
            ...groundDesc.depthStencil, 
            stencilFront: markFace,
            stencilBack: markFace
        }
    });
    const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: cameraBuffer } }]
    });

    // Reflected teapot bind group
    const reflectedBindGroup = device.createBindGroup({
        layout: reflectedPipeline.getBindGroupLayout(0),
        entries: [{
            binding: 0,
            resource: {
                buffer: reflectedCameraBuffer
            }
        }]
    });

    // Ground bind group
    const groundBindGroup = device.createBindGroup({

        layout: groundPipeline.getBindGroupLayout(0),
        entries: [
            {
                binding: 0,
                resource: { buffer: cameraBuffer }
            },
            {
                binding: 1,
                resource: marbleTexture.createView()
            },
            {
                binding: 2,
                resource: marbleSampler
            }
        ]
    });

    const markBindGroup = device.createBindGroup({
    layout: markPipeline.getBindGroupLayout(0),
    entries: [
        { binding: 0, resource: { buffer: cameraBuffer } },
        { binding: 1, resource: marbleTexture.createView() },
        { binding: 2, resource: marbleSampler }
    ]
    });
    // Create depth texture
    const depthTexture = device.createTexture({

        size: [
            canvas.width,
            canvas.height
        ],

        format: "depth24plus-stencil8",
        usage: GPUTextureUsage.RENDER_ATTACHMENT
    });

    // Update uniform buffer
    // Reflection matrix across the ground plane (y = -1)
    const reflectionMatrix = new Float32Array([
        1,  0, 0, 0,
        0, -1, 0, 0,
        0,  0, 1, 0,
        0, -2, 0, 1
    ]);

    // Update uniform buffers
    function updateUniformBuffer() {
        const translationMatrix = new Float32Array([
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            teapotPosition[0], teapotPosition[1], teapotPosition[2], 1
        ]);

        // Original teapot model matrix
        const modelMatrix = multiplyMatrices(
            translationMatrix,
            multiplyMatrices(rotationMatrix, scaleMatrix)
        );

        // Reflected teapot model matrix
        const reflectedModelMatrix = multiplyMatrices(
            reflectionMatrix,
            modelMatrix
        );

        // Reflect the light position across y = -1
        const reflectedLightPosition = [
            lightPosition[0],
            -2 - lightPosition[1],
            lightPosition[2]
        ];

        // Original teapot
        const cameraData = new Float32Array(36);

        cameraData.set(viewProjectionMatrix, 0);
        cameraData.set(modelMatrix, 16);
        cameraData.set([
            lightPosition[0],
            lightPosition[1],
            lightPosition[2],
            1.0
        ], 32);

        device.queue.writeBuffer(
            cameraBuffer,
            0,
            cameraData
        );

        // Reflected teapot
        const reflectedCameraData = new Float32Array(36);

        reflectedCameraData.set(reflectedViewProjectionMatrix, 0);
        reflectedCameraData.set(reflectedModelMatrix, 16);

        reflectedCameraData.set([
            reflectedLightPosition[0],
            reflectedLightPosition[1],
            reflectedLightPosition[2],
            1.0
        ], 32);

        device.queue.writeBuffer(
            reflectedCameraBuffer,
            0,
            reflectedCameraData
        );
    }

    // Render function
    function render() {
        const commandEncoder = device.createCommandEncoder();
        const renderPass = commandEncoder.beginRenderPass({

            colorAttachments: [{
                    view: context.getCurrentTexture().createView(),
                    clearValue: {
                        r: 0.65,
                        g: 0.83,
                        b: 0.95,
                        a: 1.0
                    },

                    loadOp: "clear",
                    storeOp: "store"
                }],

            depthStencilAttachment: {
                view: depthTexture.createView(),

                depthClearValue: 1.0,
                depthLoadOp: "clear",
                depthStoreOp: "store",
                stencilClearValue: 0,
                stencilLoadOp: "clear",
                stencilStoreOp: "store"
            }
        });

        // Draw original teapot
        renderPass.setPipeline(pipeline);
        renderPass.setBindGroup(0, bindGroup);
        renderPass.setVertexBuffer(0, vertexBuffer);
        renderPass.setVertexBuffer(1, normalBuffer);
        renderPass.setVertexBuffer(2, colorBuffer);
        renderPass.setIndexBuffer(indexBuffer, "uint32");
        renderPass.drawIndexed(indices.length);

         // Draw reflected teapot
        renderPass.setStencilReference(1);
        renderPass.setPipeline(markPipeline);
        renderPass.setBindGroup(0, markBindGroup);
        renderPass.setVertexBuffer(0, groundVertexBuffer);
        renderPass.setVertexBuffer(1, groundTexCoordBuffer);
        renderPass.setIndexBuffer(groundIndexBuffer, "uint16");
        renderPass.drawIndexed(6);
        renderPass.setPipeline(reflectedPipeline);
        renderPass.setBindGroup(0, reflectedBindGroup);
        renderPass.setVertexBuffer(0, vertexBuffer);
        renderPass.setVertexBuffer(1, normalBuffer);
        renderPass.setVertexBuffer(2, colorBuffer);
        renderPass.setIndexBuffer(indexBuffer, "uint32");
        renderPass.drawIndexed(indices.length);

        // Draw ground
        renderPass.setPipeline(groundPipeline);
        renderPass.setBindGroup(0, groundBindGroup);
        renderPass.setVertexBuffer(0, groundVertexBuffer);
        renderPass.setVertexBuffer(1, groundTexCoordBuffer);
        renderPass.setIndexBuffer(groundIndexBuffer, "uint16");
        renderPass.drawIndexed(6);
        renderPass.end();

        device.queue.submit([
            commandEncoder.finish()
        ]);
    }

    // Point light circular animation
    function animatePointLight(timestamp) {

        if (previousLightTime === 0) {
            previousLightTime = timestamp;
        }

        const deltaTime =
            (timestamp - previousLightTime) / 1000;

        previousLightTime = timestamp;

        // Update angle
        lightAngle += lightSpeed * deltaTime;
        lightPosition = [
            2 * Math.cos(lightAngle),
            2,
            -2 + 2 * Math.sin(lightAngle)
        ];

        updateUniformBuffer();

        if (lightAnimationEnabled) {
            lightAnimationFrameId =
                requestAnimationFrame(animatePointLight);
        }
    }

function animate(timestamp) {
    const deltaTime = previousTime === null ? 0 : (timestamp - previousTime) / 1000;
    previousTime = timestamp;

    if (!paused) {
        bounceTime += deltaTime;
    }

    const bounce = Math.abs(Math.sin(0.5 * bounceTime));
    teapotPosition[1] = 1.8 * (-1 + halfHeight + 2 * bounce);

    if (!paused) {
        heightSlider.value = bounce;   // slider follows the teapot
    }

    updateUniformBuffer();
    render();
    requestAnimationFrame(animate);
}

    // Initial render
    requestAnimationFrame(animate);
    render();

    // Camera helper functions
    function normalize(v) {
        const length = Math.hypot(
            v[0],
            v[1],
            v[2]
        );

        return [
            v[0] / length,
            v[1] / length,
            v[2] / length
        ];
    }

    function cross(a, b) {
        return [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0]
        ];
    }

    function dot(a, b) {
        return (
            a[0] * b[0] +
            a[1] * b[1] +
            a[2] * b[2]
        );
    }

    // Camera view matrix
    function lookAt(eye, target, up) {

        const zAxis = normalize([
            eye[0] - target[0],
            eye[1] - target[1],
            eye[2] - target[2]
        ]);

        const xAxis = normalize(cross(up, zAxis));
        const yAxis = cross(zAxis, xAxis);

        return new Float32Array([

            xAxis[0], yAxis[0], zAxis[0], 0,
            xAxis[1], yAxis[1], zAxis[1], 0,
            xAxis[2], yAxis[2], zAxis[2], 0,

            -dot(xAxis, eye),
            -dot(yAxis, eye),
            -dot(zAxis, eye),
            1
        ]);
    }

    // Perspective projection matrix
    function perspective(fov, aspect, near, far) {

        const f = 1 / Math.tan(fov / 2);
        return new Float32Array([

            f / aspect, 0, 0, 0,
            0, f, 0, 0,
            0, 0, far / (near - far), -1,
            0, 0, (near * far) / (near - far), 0

        ]);
    }

    // Matrix multiplication
    function multiplyMatrices(a, b) {
        const result = new Float32Array(16);
        for (let column = 0; column < 4; column++) {
            for (let row = 0; row < 4; row++) {

                result[column * 4 + row] =
                    a[row] * b[column * 4] +
                    a[4 + row] * b[column * 4 + 1] +
                    a[8 + row] * b[column * 4 + 2] +
                    a[12 + row] * b[column * 4 + 3];
            }
        }

        return result;
    }
    // Convert a world-space plane [nx, ny, nz, d] to camera space
    function planeToCameraSpace(plane, view, eye) {
        const [nx, ny, nz, d] = plane;
        return [
            view[0] * nx + view[4] * ny + view[8]  * nz,
            view[1] * nx + view[5] * ny + view[9]  * nz,
            view[2] * nx + view[6] * ny + view[10] * nz,
            nx * eye[0] + ny * eye[1] + nz * eye[2] + d
        ];
    }

    // Replace the near plane with the given camera-space plane
    function obliqueProjection(projection, plane) {
        // Corner of the far plane opposite the clip plane
        const q = [
            Math.sign(plane[0]) / projection[0],
            Math.sign(plane[1]) / projection[5],
            -1,
            (1 + projection[10]) / projection[14]
        ];

        const scale = 1 / (
            plane[0] * q[0] + plane[1] * q[1] +
            plane[2] * q[2] + plane[3] * q[3]
        );

        // Only the matrix's third row (depth) changes
        const result = new Float32Array(projection);
        result[2]  = plane[0] * scale;
        result[6]  = plane[1] * scale;
        result[10] = plane[2] * scale;
        result[14] = plane[3] * scale;
        return result;
}
}

// Start application
main().catch(error => {
    console.error("Application error:", error);
});