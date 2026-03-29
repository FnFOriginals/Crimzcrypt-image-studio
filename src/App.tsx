import React, { useState, useRef, useEffect } from 'react';
import { GoogleGenAI } from '@google/genai';
import { Image as ImageIcon, Wand2, Loader2, Download, AlertCircle, Sparkles, Upload, X, Maximize, Layers, Users, Palette, ListPlus, Plus, History as HistoryIcon, Trash2, Crop, RotateCw, Filter } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import localforage from 'localforage';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';

interface ReferenceImage {
  url: string;
  data: string;
  mimeType: string;
}

interface CharacterRef {
  id: string;
  name: string;
  image: ReferenceImage;
}

interface HistoryItem {
  id: string;
  timestamp: number;
  prompt: string;
  imageUrls: string[];
  aspectRatio: string;
  mode: string;
  numImages: number;
  ingredients: ReferenceImage[];
  characters: CharacterRef[];
  style: ReferenceImage | null;
}

export default function App() {
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState('1:1');
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [bulkProgress, setBulkProgress] = useState({ current: 0, total: 0 });
  const [autoUpscale, setAutoUpscale] = useState(false);
  const [styleImage, setStyleImage] = useState<ReferenceImage | null>(null);
  const [ingredientImages, setIngredientImages] = useState<ReferenceImage[]>([]);
  const [characterImages, setCharacterImages] = useState<CharacterRef[]>([]);
  const [activeTab, setActiveTab] = useState<'ingredients' | 'characters' | 'style'>('ingredients');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isUpscaling, setIsUpscaling] = useState(false);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [numImages, setNumImages] = useState(1);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const styleInputRef = useRef<HTMLInputElement>(null);
  const ingredientInputRef = useRef<HTMLInputElement>(null);
  const characterInputRef = useRef<HTMLInputElement>(null);

  const deleteHistoryItem = async (id: string) => {
    const updatedHistory = history.filter(item => item.id !== id);
    setHistory(updatedHistory);
    await localforage.setItem('crimzcrypt_history', updatedHistory);
  };

  useEffect(() => {
    localforage.getItem<HistoryItem[]>('crimzcrypt_history').then(data => {
      if (data) setHistory(data);
    });
  }, []);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, type: 'style' | 'ingredient' | 'character') => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result as string;
      const base64Data = result.split(',')[1];
      const imageObj = { url: result, data: base64Data, mimeType: file.type };
      
      if (type === 'style') {
        setStyleImage(imageObj);
      } else if (type === 'ingredient') {
        setIngredientImages(prev => {
          if (prev.length < 10) return [...prev, imageObj];
          return prev;
        });
      } else if (type === 'character') {
        setCharacterImages(prev => {
          if (prev.length < 20) return [...prev, { id: Math.random().toString(), name: '', image: imageObj }];
          return prev;
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const removeIngredient = (index: number) => {
    setIngredientImages(prev => prev.filter((_, i) => i !== index));
  };

  const removeCharacter = (id: string) => {
    setCharacterImages(prev => prev.filter(c => c.id !== id));
  };

  const updateCharacterName = (id: string, name: string) => {
    setCharacterImages(prev => prev.map(c => c.id === id ? { ...c, name } : c));
  };

  const triggerDownload = (dataUrl: string, filename: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const upscaleImageDataUrl = (originalDataUrl: string, ratio: string): Promise<string> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let targetWidth = 3840;
        let targetHeight = 3840;
        if (ratio === '16:9') { targetHeight = 2160; }
        else if (ratio === '9:16') { targetWidth = 2160; }
        else if (ratio === '4:3') { targetHeight = 2880; }
        else if (ratio === '3:4') { targetWidth = 2880; }
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
          resolve(canvas.toDataURL('image/png', 1.0));
        } else {
          reject(new Error("Canvas context failed"));
        }
      };
      img.onerror = reject;
      img.src = originalDataUrl;
    });
  };

  const handleGenerate = async () => {
    if (!prompt.trim()) return;
    
    const prompts = mode === 'bulk' 
      ? prompt.split('\n').map(p => p.trim()).filter(p => p.length > 0)
      : [prompt.trim()];

    if (prompts.length === 0) return;

    setIsGenerating(true);
    setImageUrls([]);
    setError(null);
    
    const totalGenerations = prompts.length * numImages;
    setBulkProgress({ current: 0, total: totalGenerations });

    try {
      // @ts-ignore - process.env.GEMINI_API_KEY is injected by AI Studio for free models
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        throw new Error("System API key missing. Please try refreshing the page.");
      }

      const ai = new GoogleGenAI({ apiKey });
      
      const zip = new JSZip();
      const folderName = `Crimzcrypt_Bulk_${Date.now()}`;
      const folder = zip.folder(folderName);
      let globalCounter = 0;
      const generatedUrls: string[] = [];

      for (let i = 0; i < prompts.length; i++) {
        const currentPrompt = prompts[i];

        for (let j = 0; j < numImages; j++) {
          globalCounter++;
          setBulkProgress({ current: globalCounter, total: totalGenerations });

          const parts: any[] = [];
          
          if (ingredientImages.length > 0) {
            parts.push({ text: "SUBJECT/INGREDIENTS REFERENCE: You must use the following uploaded images as the core ingredients/subject. Generate the new image using these exact elements with maximum consistency." });
            ingredientImages.forEach(img => {
              parts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
            });
          }
          
          if (characterImages.length > 0) {
            parts.push({ text: "CHARACTER REFERENCES: The following images define specific characters by name. When the prompt mentions these names, use their exact visual likeness from the provided images." });
            characterImages.forEach(char => {
              parts.push({ text: `Character Name: ${char.name || 'Unnamed Character'}` });
              parts.push({ inlineData: { data: char.image.data, mimeType: char.image.mimeType } });
            });
          }
          
          if (styleImage) {
            parts.push({ text: "STYLE REFERENCE: You must strictly use ONLY the visual style of this uploaded image (e.g., hyper-realistic, 2D, 3D, animation style, etc.). Apply this exact style to the generated image." });
            parts.push({ inlineData: { data: styleImage.data, mimeType: styleImage.mimeType } });
          }
          
          parts.push({ text: `Prompt: ${currentPrompt}` });

          const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash-image',
            contents: { parts },
            config: {
              imageConfig: {
                aspectRatio: aspectRatio,
              }
            }
          });

          const part = response.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
          
          if (part?.inlineData) {
            const base64 = part.inlineData.data;
            const mimeType = part.inlineData.mimeType || 'image/png';
            let finalDataUrl = `data:${mimeType};base64,${base64}`;
            
            if (mode === 'bulk' && autoUpscale) {
              finalDataUrl = await upscaleImageDataUrl(finalDataUrl, aspectRatio);
            }
            
            generatedUrls.push(finalDataUrl);
            setImageUrls([...generatedUrls]);

            if (mode === 'bulk') {
              const base64Data = finalDataUrl.split(',')[1];
              folder?.file(`prompt_${i + 1}_image_${j + 1}.png`, base64Data, { base64: true });
            }
            
            // Delay to prevent rate limits on free tier
            if (globalCounter < totalGenerations) {
              await new Promise(resolve => setTimeout(resolve, 4000));
            }
          } else {
            throw new Error(`No image returned for prompt: "${currentPrompt}"`);
          }
        }
      }

      if (mode === 'bulk') {
        const content = await zip.generateAsync({ type: "blob" });
        saveAs(content, `${folderName}.zip`);
      }

      // Save to history
      const newHistoryItem: HistoryItem = {
        id: Date.now().toString(),
        timestamp: Date.now(),
        prompt,
        mode,
        aspectRatio,
        numImages,
        imageUrls: generatedUrls,
        ingredients: ingredientImages,
        characters: characterImages,
        style: styleImage
      };
      
      const updatedHistory = [newHistoryItem, ...history];
      setHistory(updatedHistory);
      await localforage.setItem('crimzcrypt_history', updatedHistory);

    } catch (err: any) {
      console.error(err);
      setError(err.message || "An unknown error occurred while generating the image.");
    } finally {
      setIsGenerating(false);
      setBulkProgress({ current: 0, total: 0 });
    }
  };

  const handleUpscale = (urlToUpscale: string, index: number) => {
    setIsUpscaling(true);
    
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement('canvas');
      
      let targetWidth = 3840;
      let targetHeight = 3840;
      
      if (aspectRatio === '16:9') { targetHeight = 2160; }
      else if (aspectRatio === '9:16') { targetWidth = 2160; }
      else if (aspectRatio === '4:3') { targetHeight = 2880; }
      else if (aspectRatio === '3:4') { targetWidth = 2880; }
      
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
        
        const newUrls = [...imageUrls];
        newUrls[index] = canvas.toDataURL('image/png', 1.0);
        setImageUrls(newUrls);
      }
      setIsUpscaling(false);
    };
    img.onerror = () => {
      setError("Failed to upscale the image.");
      setIsUpscaling(false);
    };
    img.src = urlToUpscale;
  };

  return (
    <div className="min-h-screen bg-[#050505] text-white selection:bg-white/30 pb-20">
      <header className="border-b border-white/10 bg-[#050505]/80 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-white rounded-lg flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-black" />
            </div>
            <span className="font-semibold tracking-tight">Crimzcrypt Image Studio</span>
          </div>
          <div className="flex items-center gap-4">
            <button onClick={() => setShowHistory(true)} className="flex items-center gap-2 text-xs font-medium px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-full text-white transition-colors">
              <HistoryIcon className="w-4 h-4" /> History
            </button>
            <div className="text-xs font-medium px-3 py-1.5 bg-white/10 rounded-full text-white/80">
              100% Free
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-[1fr_1.5fr] gap-12">
        {/* Left Column: Controls */}
        <div className="space-y-8">
          <div>
            <h1 className="text-4xl font-semibold tracking-tight mb-4">Imagine it.<br/>Generate it.</h1>
            <p className="text-white/60 text-sm leading-relaxed">
              Describe your vision, upload references, and generate. Includes a free client-side 4K upscaler.
            </p>
          </div>

          <div className="space-y-6">
            {/* Mode Selector */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs font-medium text-white/70 uppercase tracking-wider">Generation Mode</label>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => setMode('single')}
                    className={`flex-1 py-2 rounded-xl text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                      mode === 'single' ? 'bg-white text-black shadow-lg shadow-white/10' : 'bg-[#111] border border-white/10 text-white/70 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <ImageIcon className="w-4 h-4" /> Single
                  </button>
                  <button
                    onClick={() => setMode('bulk')}
                    className={`flex-1 py-2 rounded-xl text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                      mode === 'bulk' ? 'bg-white text-black shadow-lg shadow-white/10' : 'bg-[#111] border border-white/10 text-white/70 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Layers className="w-4 h-4" /> Bulk
                  </button>
                </div>
              </div>
              
              <div className="space-y-2">
                <label className="text-xs font-medium text-white/70 uppercase tracking-wider">Images per Prompt</label>
                <div className="flex gap-2">
                  {[1, 2, 3, 4].map(num => (
                    <button
                      key={num}
                      onClick={() => setNumImages(num)}
                      className={`flex-1 py-2 rounded-xl text-sm font-medium transition-all ${
                        numImages === num ? 'bg-white text-black shadow-lg shadow-white/10' : 'bg-[#111] border border-white/10 text-white/70 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {num}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* References Tabs */}
            <div className="bg-[#111] border border-white/10 rounded-2xl overflow-hidden">
              <div className="flex border-b border-white/10">
                <button
                  onClick={() => setActiveTab('ingredients')}
                  className={`flex-1 py-3 px-4 text-sm font-medium flex items-center justify-center gap-2 transition-colors ${activeTab === 'ingredients' ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white/80 hover:bg-white/5'}`}
                >
                  <ListPlus className="w-4 h-4" />
                  Ingredients ({ingredientImages.length}/10)
                </button>
                <button
                  onClick={() => setActiveTab('characters')}
                  className={`flex-1 py-3 px-4 text-sm font-medium flex items-center justify-center gap-2 transition-colors border-l border-white/10 ${activeTab === 'characters' ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white/80 hover:bg-white/5'}`}
                >
                  <Users className="w-4 h-4" />
                  Characters ({characterImages.length}/20)
                </button>
                <button
                  onClick={() => setActiveTab('style')}
                  className={`flex-1 py-3 px-4 text-sm font-medium flex items-center justify-center gap-2 transition-colors border-l border-white/10 ${activeTab === 'style' ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white/80 hover:bg-white/5'}`}
                >
                  <Palette className="w-4 h-4" />
                  Style {styleImage ? '(1/1)' : '(0/1)'}
                </button>
              </div>

              <div className="p-6">
                {/* Ingredients Content */}
                {activeTab === 'ingredients' && (
                  <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <p className="text-xs text-white/50">Upload up to 10 images to use as core ingredients/subjects.</p>
                          <input type="file" accept="image/*" className="hidden" ref={ingredientInputRef} onChange={(e) => handleFileUpload(e, 'ingredient')} />
                          <button 
                            onClick={() => ingredientInputRef.current?.click()}
                            disabled={ingredientImages.length >= 10}
                            className="text-xs bg-white text-black px-3 py-1.5 rounded-lg font-medium flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Plus className="w-3 h-3" /> Add
                          </button>
                        </div>
                        <div className="grid grid-cols-5 gap-3">
                          {ingredientImages.map((img, idx) => (
                            <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-white/20 group">
                              <img src={img.url} alt={`Ingredient ${idx + 1}`} className="w-full h-full object-cover" />
                              <button onClick={() => removeIngredient(idx)} className="absolute top-1 right-1 bg-black/60 p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black">
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                          {ingredientImages.length === 0 && (
                            <div className="col-span-5 py-8 text-center text-white/30 text-sm border border-dashed border-white/10 rounded-xl">
                              No ingredients added yet.
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Characters Content */}
                    {activeTab === 'characters' && (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <p className="text-xs text-white/50">Upload up to 20 characters and name them to use in prompts.</p>
                          <input type="file" accept="image/*" className="hidden" ref={characterInputRef} onChange={(e) => handleFileUpload(e, 'character')} />
                          <button 
                            onClick={() => characterInputRef.current?.click()}
                            disabled={characterImages.length >= 20}
                            className="text-xs bg-white text-black px-3 py-1.5 rounded-lg font-medium flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Plus className="w-3 h-3" /> Add
                          </button>
                        </div>
                        <div className="grid grid-cols-4 gap-4">
                          {characterImages.map((char) => (
                            <div key={char.id} className="space-y-2">
                              <div className="relative aspect-square rounded-xl overflow-hidden border border-white/20 group">
                                <img src={char.image.url} alt="Character" className="w-full h-full object-cover" />
                                <button onClick={() => removeCharacter(char.id)} className="absolute top-1 right-1 bg-black/60 p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black">
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                              <input
                                type="text"
                                placeholder="Character Name"
                                value={char.name}
                                onChange={(e) => updateCharacterName(char.id, e.target.value)}
                                className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
                              />
                            </div>
                          ))}
                          {characterImages.length === 0 && (
                            <div className="col-span-4 py-8 text-center text-white/30 text-sm border border-dashed border-white/10 rounded-xl">
                              No characters added yet.
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Style Content */}
                    {activeTab === 'style' && (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <p className="text-xs text-white/50">Upload 1 image to define the visual style (2D, 3D, Anime, etc.).</p>
                          <input type="file" accept="image/*" className="hidden" ref={styleInputRef} onChange={(e) => handleFileUpload(e, 'style')} />
                          {!styleImage && (
                            <button 
                              onClick={() => styleInputRef.current?.click()}
                              className="text-xs bg-white text-black px-3 py-1.5 rounded-lg font-medium flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" /> Add
                            </button>
                          )}
                        </div>
                        {styleImage && (
                          <div className="relative aspect-video rounded-xl overflow-hidden border border-white/20 group">
                            <img src={styleImage.url} alt="Style" className="w-full h-full object-cover" />
                            <button onClick={() => setStyleImage(null)} className="absolute top-1 right-1 bg-black/60 p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black">
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                        {!styleImage && (
                          <div className="py-8 text-center text-white/30 text-sm border border-dashed border-white/10 rounded-xl">
                            No style reference added.
                          </div>
                        )}
                      </div>
                    )}

                {/* Characters Content */}
                {activeTab === 'characters' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-white/50">Upload up to 20 characters and name them to use in prompts.</p>
                      <input type="file" accept="image/*" className="hidden" ref={characterInputRef} onChange={(e) => handleFileUpload(e, 'character')} />
                      <button 
                        onClick={() => characterInputRef.current?.click()}
                        disabled={characterImages.length >= 20}
                        className="text-xs bg-white text-black px-3 py-1.5 rounded-lg font-medium flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    </div>
                    <div className="grid grid-cols-4 gap-4">
                      {characterImages.map((char) => (
                        <div key={char.id} className="space-y-2">
                          <div className="relative aspect-square rounded-xl overflow-hidden border border-white/20 group">
                            <img src={char.image.url} alt="Character" className="w-full h-full object-cover" />
                            <button onClick={() => removeCharacter(char.id)} className="absolute top-1 right-1 bg-black/60 p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black">
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                          <input
                            type="text"
                            placeholder="Character Name"
                            value={char.name}
                            onChange={(e) => updateCharacterName(char.id, e.target.value)}
                            className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
                          />
                        </div>
                      ))}
                      {characterImages.length === 0 && (
                        <div className="col-span-4 py-8 text-center text-white/30 text-sm border border-dashed border-white/10 rounded-xl">
                          No characters added yet.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Style Content */}
                {activeTab === 'style' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-white/50">Upload 1 image to define the visual style (2D, 3D, Anime, etc.).</p>
                      <input type="file" accept="image/*" className="hidden" ref={styleInputRef} onChange={(e) => handleFileUpload(e, 'style')} />
                    </div>
                    {styleImage ? (
                      <div className="relative w-32 aspect-square rounded-xl overflow-hidden border border-white/20 group">
                        <img src={styleImage.url} alt="Style Reference" className="w-full h-full object-cover" />
                        <button onClick={() => setStyleImage(null)} className="absolute top-1 right-1 bg-black/60 p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black">
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <button 
                        onClick={() => styleInputRef.current?.click()}
                        className="w-32 aspect-square rounded-xl border border-dashed border-white/20 hover:border-white/40 hover:bg-white/5 transition-all flex flex-col items-center justify-center gap-2 text-white/50 hover:text-white/80"
                      >
                        <Upload className="w-5 h-5" />
                        <span className="text-xs">Upload Style</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-white/70 uppercase tracking-wider">Aspect Ratio</label>
              <div className="flex flex-wrap gap-2">
                {['1:1', '16:9', '9:16', '4:3', '3:4'].map(ratio => (
                  <button
                    key={ratio}
                    onClick={() => setAspectRatio(ratio)}
                    className={`px-4 py-2 rounded-xl text-sm font-medium transition-all ${
                      aspectRatio === ratio 
                        ? 'bg-white text-black shadow-lg shadow-white/10' 
                        : 'bg-[#111] border border-white/10 text-white/70 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={mode === 'bulk' ? "Prompt 1...\nPrompt 2...\nPrompt 3..." : "A neon hologram of a cat driving at top speed through a cyberpunk city, cinematic lighting..."}
                className="w-full h-32 bg-[#111] border border-white/10 rounded-2xl p-4 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-white/20 resize-none transition-all"
                disabled={isGenerating}
              />
            </div>

            {mode === 'bulk' && (
              <label className="flex items-center gap-3 cursor-pointer group">
                <div className="relative flex items-center justify-center w-5 h-5 border border-white/30 rounded bg-[#111] group-hover:border-white/60 transition-colors">
                  <input 
                    type="checkbox" 
                    className="opacity-0 absolute inset-0 cursor-pointer"
                    checked={autoUpscale}
                    onChange={(e) => setAutoUpscale(e.target.checked)}
                    disabled={isGenerating}
                  />
                  {autoUpscale && <div className="w-3 h-3 bg-white rounded-sm" />}
                </div>
                <span className="text-sm text-white/70 group-hover:text-white transition-colors">
                  Auto-Upscale to 4K before downloading (slower)
                </span>
              </label>
            )}

            {error && (
              <div className="bg-red-500/10 border border-red-500/20 text-red-400 text-sm p-4 rounded-xl flex items-start gap-3">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <p>{error}</p>
              </div>
            )}

            <button
              onClick={handleGenerate}
              disabled={isGenerating || !prompt.trim()}
              className="w-full bg-white text-black font-medium py-4 px-6 rounded-xl hover:bg-white/90 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 group"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  {mode === 'bulk' && bulkProgress.total > 0 
                    ? `Generating ${bulkProgress.current} of ${bulkProgress.total}...` 
                    : 'Generating Image...'}
                </>
              ) : (
                <>
                  <Wand2 className="w-5 h-5 group-hover:rotate-12 transition-transform" />
                  {mode === 'bulk' ? 'Generate & Download All' : 'Generate Free Image'}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Column: Output */}
        <div className="space-y-4">
          <div className={`relative ${imageUrls.length > 1 ? '' : 'aspect-square lg:aspect-auto lg:h-[600px]'} bg-[#111] border border-white/10 rounded-3xl overflow-hidden flex items-center justify-center shadow-2xl min-h-[400px]`}>
            <AnimatePresence mode="wait">
              {isGenerating ? (
                <motion.div 
                  key="loading"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="absolute inset-0 flex flex-col items-center justify-center bg-[#050505]/80 backdrop-blur-sm z-10"
                >
                  <Loader2 className="w-10 h-10 text-white animate-spin mb-6" />
                  <p className="text-sm font-medium tracking-wide animate-pulse">Painting your image...</p>
                </motion.div>
              ) : imageUrls.length > 0 ? (
                <motion.div 
                  key="image"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className={`w-full h-full p-4 grid gap-4 ${imageUrls.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}
                >
                  {imageUrls.map((url, idx) => (
                    <div key={idx} className="relative group flex items-center justify-center bg-black/50 rounded-xl overflow-hidden border border-white/5 aspect-square">
                      <img 
                        src={url} 
                        alt={`${prompt} - ${idx + 1}`}
                        className="w-full h-full object-contain"
                      />
                      <div className="absolute bottom-4 right-4 flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-all">
                        <button 
                          onClick={() => handleUpscale(url, idx)}
                          disabled={isUpscaling}
                          className="bg-black/60 hover:bg-black/90 backdrop-blur-md text-white px-3 py-2 rounded-full flex items-center gap-2 shadow-xl border border-white/10 disabled:opacity-50"
                          title="Upscale to 4K"
                        >
                          {isUpscaling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Maximize className="w-4 h-4" />}
                          <span className="text-xs font-medium">{isUpscaling ? 'Upscaling...' : '4K'}</span>
                        </button>
                        <button 
                          onClick={() => triggerDownload(url, `image-${idx + 1}.png`)}
                          className="bg-white hover:bg-white/90 text-black p-2 rounded-full shadow-xl"
                          title="Download Image"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </motion.div>
              ) : (
                <motion.div 
                  key="empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-center text-white/30 p-8"
                >
                  <ImageIcon className="w-12 h-12 mx-auto mb-4 opacity-50" />
                  <p className="text-sm">Your generated images will appear here.</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          
          {imageUrls.length > 0 && (
            <div className="flex items-center justify-center gap-2 bg-[#111] p-2 rounded-full border border-white/10">
              <button className="p-2 hover:bg-white/10 rounded-full text-white/70 hover:text-white" title="Crop"><Crop className="w-5 h-5"/></button>
              <button className="p-2 hover:bg-white/10 rounded-full text-white/70 hover:text-white" title="Rotate"><RotateCw className="w-5 h-5"/></button>
              <button className="p-2 hover:bg-white/10 rounded-full text-white/70 hover:text-white" title="Filters"><Filter className="w-5 h-5"/></button>
            </div>
          )}
          
          {imageUrls.length > 0 && (
            <p className="text-center text-xs text-white/40">
              Note: The 4K Upscaler uses your browser to enhance resolution client-side, keeping the app 100% free.
            </p>
          )}
        </div>
      </main>

      {/* History Modal */}
      <AnimatePresence>
        {showHistory && (
          <motion.div 
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex justify-end"
          >
            <motion.div 
              initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
              className="w-full max-w-md bg-[#111] border-l border-white/10 h-full overflow-y-auto flex flex-col shadow-2xl"
            >
              <div className="flex items-center justify-between p-6 border-b border-white/10 sticky top-0 bg-[#111]/90 backdrop-blur-md z-10">
                <h2 className="text-xl font-bold flex items-center gap-2"><HistoryIcon className="w-5 h-5" /> History</h2>
                <button onClick={() => setShowHistory(false)} className="p-2 hover:bg-white/10 rounded-full transition-colors"><X className="w-5 h-5"/></button>
              </div>
              
              <div className="p-6 space-y-6 flex-1">
                {history.length === 0 ? (
                  <div className="text-white/50 text-center py-10 flex flex-col items-center gap-3">
                    <HistoryIcon className="w-8 h-8 opacity-50" />
                    <p>No history yet.</p>
                  </div>
                ) : (
                  history.map(item => (
                    <div key={item.id} className="bg-black/50 border border-white/10 rounded-xl p-4 space-y-4 hover:border-white/20 transition-colors">
                      <div className="flex justify-between items-start gap-2">
                        <p className="text-sm text-white/90 line-clamp-3 font-medium">{item.prompt}</p>
                        <button 
                          onClick={() => deleteHistoryItem(item.id)}
                          className="p-1.5 hover:bg-red-500/20 text-white/40 hover:text-red-400 rounded-lg transition-colors"
                          title="Delete Project"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2 text-[10px] text-white/50 uppercase tracking-wider font-semibold">
                        <span className="bg-white/5 px-2 py-1 rounded-md">{new Date(item.timestamp).toLocaleDateString()}</span>
                        <span className="bg-white/5 px-2 py-1 rounded-md">{item.aspectRatio}</span>
                        <span className="bg-white/5 px-2 py-1 rounded-md">{item.mode}</span>
                        <span className="bg-white/5 px-2 py-1 rounded-md">{item.numImages}x</span>
                      </div>
                      <div className={`grid gap-2 ${item.imageUrls.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                        {item.imageUrls.slice(0, 4).map((url: string, i: number) => (
                          <div key={i} className="aspect-square rounded-lg overflow-hidden border border-white/10 bg-black">
                            <img src={url} className="w-full h-full object-cover" alt="History thumbnail" />
                          </div>
                        ))}
                      </div>
                      <button 
                        onClick={() => {
                          setPrompt(item.prompt);
                          setAspectRatio(item.aspectRatio);
                          setMode(item.mode as 'single' | 'bulk');
                          setNumImages(item.numImages || 1);
                          setIngredientImages(item.ingredients || []);
                          setCharacterImages(item.characters || []);
                          setStyleImage(item.style || null);
                          setImageUrls(item.imageUrls || []);
                          setShowHistory(false);
                        }}
                        className="w-full py-2.5 bg-white/10 hover:bg-white/20 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
                      >
                        <Sparkles className="w-4 h-4" /> Restore Project
                      </button>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}

      </AnimatePresence>
    </div>
  );
}
