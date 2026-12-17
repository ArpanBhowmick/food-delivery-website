import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsUpDown,
  Clock,
  Headphones,
  Lightbulb,
  Loader2,
  LocateFixed,
  Navigation,
  Search,
  Store,
  UploadCloud,
  X,
} from "lucide-react";
import prePreview from "../../assets/pre-preview2.png";
import { useForm, type Resolver } from "react-hook-form";
import {
  createEditRestaurantSchema,
  type EditRestaurantForm,
} from "@/schema/restaurantSchema";
import { ITEM_CATEGORIES } from "@/schema/itemSchema";
import { zodResolver } from "@hookform/resolvers/zod";
import { useCallback, useEffect, useRef, useState } from "react";
import { states, cities } from "@/data/locations";
import { useShopApi } from "@/hook/useShopApi";
import axios from "axios";
import { Link, useNavigate, useParams } from "react-router-dom";
import TipsCard from "@/components/owner/TipsCard";
import useForwardGeocode from "@/hook/useForwardGeocode";
import useReverseGeocode from "@/hook/useReverseGeocode";
import LocationMap from "@/components/map/LocationMap";
import type { IShop } from "@/types/shop.types";
import { useDispatch } from "react-redux";
import type { AppDispatch } from "@/store/store";
import { updateShop } from "@/store/shopSlice";

const DEFAULT_LATITUDE = 22.5726;
const DEFAULT_LONGITUDE = 88.3639;

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

interface CustomerPreviewBackendData {
  rating?: number | string | null;
  description?: string | null;
  cuisineCategories?: string[] | string | null;
  cuisines?: string[] | string | null;
  tags?: string[] | string | null;
  distance?: number | string | null;
  deliveryTime?: number | string | null;
  time?: number | string | null;
}

const PREVIEW_FALLBACKS = {
  rating: "4.8",
  distance: "2.1 km",
  deliveryTime: "25 min",
};

const resolvePreviewRating = (
  backendData?: CustomerPreviewBackendData,
): string => {
  const rawRating = backendData?.rating;
  if (typeof rawRating === "number" && Number.isFinite(rawRating)) {
    return String(rawRating);
  }
  if (typeof rawRating === "string" && rawRating.trim().length > 0) {
    return rawRating.trim();
  }
  return PREVIEW_FALLBACKS.rating;
};

const resolvePreviewDescription = (
  formDescription?: string,
  backendData?: CustomerPreviewBackendData,
): string => {
  if (typeof formDescription === "string" && formDescription.trim().length > 0) {
    return formDescription.trim();
  }
  const rawDescription = backendData?.description;
  if (
    typeof rawDescription === "string" &&
    rawDescription.trim().length > 0
  ) {
    return rawDescription.trim();
  }
  return "No restaurant description added yet.";
};

const resolvePreviewCategories = (
  formTags?: string[],
  backendData?: CustomerPreviewBackendData,
): string[] => {
  if (Array.isArray(formTags) && formTags.length > 0) {
    return formTags.map((item) => item.trim()).filter(Boolean);
  }

  const rawCategories =
    backendData?.cuisineCategories ??
    backendData?.cuisines ??
    backendData?.tags;

  if (Array.isArray(rawCategories)) {
    const cleaned = rawCategories.map((item) => item.trim()).filter(Boolean);
    if (cleaned.length > 0) {
      return cleaned;
    }
  } else if (
    typeof rawCategories === "string" &&
    rawCategories.trim().length > 0
  ) {
    const cleaned = rawCategories
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  return [];
};

const resolvePreviewDistance = (
  backendData?: CustomerPreviewBackendData,
): string => {
  const rawDistance = backendData?.distance;
  if (typeof rawDistance === "number" && Number.isFinite(rawDistance)) {
    return `${rawDistance} km`;
  }
  if (typeof rawDistance === "string" && rawDistance.trim().length > 0) {
    return rawDistance.trim();
  }
  return PREVIEW_FALLBACKS.distance;
};

const resolvePreviewDeliveryTime = (
  backendData?: CustomerPreviewBackendData,
): string => {
  const rawDeliveryTime = backendData?.deliveryTime ?? backendData?.time;
  if (
    typeof rawDeliveryTime === "number" &&
    Number.isFinite(rawDeliveryTime)
  ) {
    return `${rawDeliveryTime} min`;
  }
  if (
    typeof rawDeliveryTime === "string" &&
    rawDeliveryTime.trim().length > 0
  ) {
    return rawDeliveryTime.trim();
  }
  return PREVIEW_FALLBACKS.deliveryTime;
};

interface InitialShopSnapshot {
  name: string;
  state: string;
  city: string;
  address: string;
  description: string;
  categoryTags: string[];
  latitude: number | null;
  longitude: number | null;
  imageUrl: string | null;
}

const isPredefinedCategory = (tag: string): boolean =>
  (ITEM_CATEGORIES as readonly string[]).includes(tag.trim());

const areTagListsEqual = (a: string[], b: string[]): boolean => {
  const trimmedA = a.map((tag) => tag.trim());
  const trimmedB = b.map((tag) => tag.trim());
  return (
    trimmedA.length === trimmedB.length &&
    trimmedA.every((tag, idx) => tag === trimmedB[idx])
  );
};

const EditRestaurant = () => {
  const { shopId } = useParams<{ shopId: string }>();
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();

  const { getShopById, editShop } = useShopApi();
  const { searchLocation } = useForwardGeocode();
  const { reverseGeocode } = useReverseGeocode();

  const [loadedShop, setLoadedShop] = useState<IShop | null>(null);
  const [isLoadingShop, setIsLoadingShop] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [previewUrl, setPreviewUrl] = useState(prePreview);
  const [isDragging, setIsDragging] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [noChangesMessage, setNoChangesMessage] = useState<string | null>(null);
  const [categorySearch, setCategorySearch] = useState("");
  const [isCategoryDropdownOpen, setIsCategoryDropdownOpen] = useState(false);
  const [categorySelectionError, setCategorySelectionError] = useState<
    string | null
  >(null);

  const [latitude, setLatitude] = useState<number>(DEFAULT_LATITUDE);
  const [longitude, setLongitude] = useState<number>(DEFAULT_LONGITUDE);
  const [hasSavedCoordinates, setHasSavedCoordinates] = useState(false);
  const [hasLocationChanged, setHasLocationChanged] = useState(false);

  const [availableStates, setAvailableStates] = useState<string[]>(states);
  const [availableCities, setAvailableCities] = useState<string[]>([]);

  const initialSnapshotRef = useRef<InitialShopSnapshot | null>(null);
  const editSchemaRef = useRef(createEditRestaurantSchema());

  // Dynamic resolver wrapper so RHF always validates against the latest loaded shop's constraints
  const dynamicResolver = useCallback<Resolver<EditRestaurantForm>>(
    (values, context, options) =>
      zodResolver(editSchemaRef.current)(values, context, options),
    [],
  );

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<EditRestaurantForm>({
    resolver: dynamicResolver,
    defaultValues: {
      name: "",
      state: "",
      city: "",
      address: "",
      description: "",
      categoryTags: [],
      image: undefined,
    },
  });

  // Watch form fields for live preview and counters
  const name = watch("name");
  const city = watch("city");
  const state = watch("state");
  const address = watch("address");
  const description = watch("description");
  const categoryTags = watch("categoryTags") ?? [];
  const image = watch("image");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);

  // Refs to prevent initial hydration & stale async responses from clobbering user/saved state
  const fetchRequestIdRef = useRef(0);
  const geocodeRequestIdRef = useRef(0);
  const skipCityResetRef = useRef(false);
  const skipStateCityGeocodeRef = useRef(false);
  const skipAddressGeocodeRef = useRef(false);
  const hydratedStateCityRef = useRef<string>("");
  const hydratedAddressRef = useRef<string>("");

  const getShopByIdRef = useRef(getShopById);
  getShopByIdRef.current = getShopById;
  const searchLocationRef = useRef(searchLocation);
  searchLocationRef.current = searchLocation;
  const reverseGeocodeRef = useRef(reverseGeocode);
  reverseGeocodeRef.current = reverseGeocode;

  const hydrateFromShop = useCallback(
    (shop: IShop) => {
      const initialName = shop.name?.trim() ?? "";
      const initialState = shop.state?.trim() ?? "";
      const initialCity = shop.city?.trim() ?? "";
      const initialAddress = shop.address?.trim() ?? "";
      const initialDescription = shop.description?.trim() ?? "";
      const initialTags = Array.isArray(shop.categoryTags)
        ? shop.categoryTags.map((tag) => tag.trim()).filter(Boolean)
        : [];
      const existingImageUrl = shop.image?.url || null;

      const coords = shop.location?.coordinates;
      const validCoords =
        Array.isArray(coords) &&
        coords.length === 2 &&
        Number.isFinite(coords[0]) &&
        Number.isFinite(coords[1]);

      const savedLng = validCoords ? coords[0] : null;
      const savedLat = validCoords ? coords[1] : null;

      initialSnapshotRef.current = {
        name: initialName,
        state: initialState,
        city: initialCity,
        address: initialAddress,
        description: initialDescription,
        categoryTags: initialTags,
        latitude: savedLat,
        longitude: savedLng,
        imageUrl: existingImageUrl,
      };

      editSchemaRef.current = createEditRestaurantSchema({
        allowEmptyDescription: initialDescription.length === 0,
        initialCategoryTags: initialTags,
      });

      // Prevent state/city/address watchers from wiping city or re-geocoding saved coordinates
      // Only arm skip refs when reset() will actually change the watched value so an unchanged
      // field (e.g. empty address or Discard Changes) doesn't leave a stale skip flag armed.
      const prevState = getValues("state");
      const prevCity = getValues("city");
      const prevAddress = getValues("address");

      skipCityResetRef.current = initialState !== prevState;
      skipStateCityGeocodeRef.current =
        initialState !== prevState || initialCity !== prevCity;
      skipAddressGeocodeRef.current = initialAddress !== prevAddress;
      hydratedStateCityRef.current = `${initialCity}|${initialState}`;
      hydratedAddressRef.current = initialAddress;
      geocodeRequestIdRef.current += 1;

      setAvailableStates(
        initialState && !states.includes(initialState)
          ? [...states, initialState]
          : [...states],
      );

      const seededCities = cities[initialState as keyof typeof cities];
      const nextCities: string[] = seededCities ? [...seededCities] : [];
      if (initialCity && !nextCities.includes(initialCity)) {
        nextCities.push(initialCity);
      }
      setAvailableCities(nextCities);

      setLatitude(savedLat ?? DEFAULT_LATITUDE);
      setLongitude(savedLng ?? DEFAULT_LONGITUDE);
      setHasSavedCoordinates(validCoords);
      setHasLocationChanged(false);

      setLoadedShop(shop);
      setCategorySearch("");
      setIsCategoryDropdownOpen(false);
      setCategorySelectionError(null);
      setSubmitError(null);
      setNoChangesMessage(null);
      setPreviewUrl(existingImageUrl || prePreview);

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      reset({
        name: initialName,
        state: initialState,
        city: initialCity,
        address: initialAddress,
        description: initialDescription,
        categoryTags: initialTags,
        image: undefined,
      });
    },
    [reset, getValues],
  );

  // Fetch selected restaurant whenever route shopId changes
  useEffect(() => {
    const requestId = ++fetchRequestIdRef.current;

    if (!shopId) {
      setLoadedShop(null);
      setLoadError("Restaurant ID is missing.");
      setIsLoadingShop(false);
      return;
    }

    let isMounted = true;
    setIsLoadingShop(true);
    setLoadError(null);
    setLoadedShop(null);

    const fetchShop = async () => {
      try {
        const response = await getShopByIdRef.current(shopId);

        if (!isMounted || requestId !== fetchRequestIdRef.current) {
          return;
        }

        const fetchedShop = response?.shop as IShop | undefined;
        if (!fetchedShop) {
          setLoadError("Restaurant not found.");
          return;
        }

        hydrateFromShop(fetchedShop);
      } catch (error) {
        if (!isMounted || requestId !== fetchRequestIdRef.current) {
          return;
        }

        if (axios.isAxiosError(error)) {
          const status = error.response?.status;
          const serverMessage = error.response?.data?.message;

          if (status === 403) {
            setLoadError(
              serverMessage ||
                "You are not authorized to edit this restaurant.",
            );
          } else if (status === 404 || status === 400) {
            setLoadError(serverMessage || "Restaurant not found.");
          } else {
            setLoadError(
              serverMessage ||
                "Unable to load restaurant details. Please try again.",
            );
          }
        } else {
          setLoadError("Unable to load restaurant details. Please try again.");
        }
      } finally {
        if (isMounted && requestId === fetchRequestIdRef.current) {
          setIsLoadingShop(false);
        }
      }
    };

    fetchShop();

    return () => {
      isMounted = false;
    };
  }, [shopId, reloadNonce, hydrateFromShop]);

  // Close category dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        categoryDropdownRef.current &&
        !categoryDropdownRef.current.contains(event.target as Node)
      ) {
        setIsCategoryDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const existingImageUrl = loadedShop?.image?.url || null;

  // Update preview URL whenever selected image file or saved image changes
  useEffect(() => {
    if (!image) {
      setPreviewUrl(existingImageUrl || prePreview);
      return;
    }

    const objectUrl = URL.createObjectURL(image);
    setPreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [image, existingImageUrl]);

  // Update available cities (and clear city only on user-initiated state changes)
  useEffect(() => {
    if (!state) {
      setAvailableCities([]);
      if (skipCityResetRef.current) {
        skipCityResetRef.current = false;
      } else {
        setValue("city", "");
      }
      return;
    }

    const stateCities = cities[state as keyof typeof cities];
    const nextCities: string[] = stateCities ? [...stateCities] : [];

    if (skipCityResetRef.current) {
      skipCityResetRef.current = false;
      const currentCity = getValues("city");
      if (currentCity && !nextCities.includes(currentCity)) {
        nextCities.push(currentCity);
      }
      setAvailableCities(nextCities);
      return;
    }

    setValue("city", "");
    setAvailableCities(nextCities);
  }, [state, setValue, getValues]);

  // Forward geocode when the user changes state & city
  useEffect(() => {
    if (skipStateCityGeocodeRef.current) {
      skipStateCityGeocodeRef.current = false;
      return;
    }

    if (!state || !city) return;

    const stateCityKey = `${city}|${state}`;
    if (stateCityKey === hydratedStateCityRef.current) return;

    const geocodeRequestId = ++geocodeRequestIdRef.current;

    const updateMapLocation = async () => {
      const location = await searchLocationRef.current(`${city}, ${state}`);

      if (!location || geocodeRequestId !== geocodeRequestIdRef.current) {
        return;
      }

      hydratedStateCityRef.current = stateCityKey;
      setLatitude(location.latitude);
      setLongitude(location.longitude);
      setHasLocationChanged(true);
    };

    updateMapLocation();
  }, [state, city]);

  // Debounced forward geocode when the user edits address
  useEffect(() => {
    if (skipAddressGeocodeRef.current) {
      skipAddressGeocodeRef.current = false;
      return;
    }

    const currentCity = getValues("city");
    const currentState = getValues("state");
    if (!address || !currentCity || !currentState) return;
    if (address.trim() === hydratedAddressRef.current) return;
    hydratedAddressRef.current = "";

    const timer = setTimeout(async () => {
      const geocodeRequestId = ++geocodeRequestIdRef.current;
      const location = await searchLocationRef.current(
        `${address}, ${currentCity}, ${currentState}`,
      );

      if (!location || geocodeRequestId !== geocodeRequestIdRef.current) {
        return;
      }

      hydratedAddressRef.current = address.trim();
      setLatitude(location.latitude);
      setLongitude(location.longitude);
      setHasLocationChanged(true);
    }, 700);

    return () => clearTimeout(timer);
  }, [address, getValues]);

  const applyImageFile = (file?: File) => {
    if (!file) return;
    setNoChangesMessage(null);
    setValue("image", file, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    applyImageFile(e.target.files?.[0]);
  };

  const handleDiscardNewImage = () => {
    setValue("image", undefined, { shouldValidate: true });
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    applyImageFile(e.dataTransfer.files?.[0]);
  };

  const normalizedCategorySearch = categorySearch.trim().toLowerCase();
  const filteredCategories = ITEM_CATEGORIES.filter((category) =>
    category.toLowerCase().includes(normalizedCategorySearch),
  );

  const handleSelectCategory = (
    category: (typeof ITEM_CATEGORIES)[number],
  ) => {
    setNoChangesMessage(null);

    if (categoryTags.length >= 3) {
      setCategorySelectionError("You can add at most 3 category tags.");
      setIsCategoryDropdownOpen(false);
      return;
    }

    if (categoryTags.some((tag) => tag.toLowerCase() === category.toLowerCase())) {
      setCategorySelectionError(`"${category}" is already selected.`);
      return;
    }

    const nextTags = [...categoryTags, category];
    setValue("categoryTags", nextTags, {
      shouldValidate: true,
      shouldDirty: true,
    });
    setCategorySearch("");
    setCategorySelectionError(null);

    if (nextTags.length >= 3) {
      setIsCategoryDropdownOpen(false);
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setNoChangesMessage(null);
    setValue(
      "categoryTags",
      categoryTags.filter((tag) => tag !== tagToRemove),
      {
        shouldValidate: true,
        shouldDirty: true,
      },
    );
    setCategorySelectionError(null);
  };

  const handleCategorySearchKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (e.key === "Escape") {
      setIsCategoryDropdownOpen(false);
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();

      if (categoryTags.length >= 3) {
        setCategorySelectionError("You can add at most 3 category tags.");
        setIsCategoryDropdownOpen(false);
        return;
      }

      const query = categorySearch.trim().toLowerCase();
      if (!query) return;

      const exactMatch = ITEM_CATEGORIES.find(
        (category) => category.toLowerCase() === query,
      );

      if (!exactMatch) return;

      if (
        categoryTags.some(
          (tag) => tag.toLowerCase() === exactMatch.toLowerCase(),
        )
      ) {
        setCategorySelectionError(`"${exactMatch}" is already selected.`);
        return;
      }

      handleSelectCategory(exactMatch);
    }
  };

  // Handle map drag -> reverse geocode
  const handleMapLocationChange = useCallback(
    async (newLatitude: number, newLongitude: number) => {
      const geocodeRequestId = ++geocodeRequestIdRef.current;

      setLatitude(newLatitude);
      setLongitude(newLongitude);
      setHasLocationChanged(true);
      setNoChangesMessage(null);

      const location = await reverseGeocodeRef.current(
        newLatitude,
        newLongitude,
      );

      if (!location || geocodeRequestId !== geocodeRequestIdRef.current) {
        return;
      }

      if (location.state) {
        setAvailableStates((prev) =>
          prev.includes(location.state) ? prev : [...prev, location.state],
        );
      }

      const prevState = getValues("state");
      const prevCity = getValues("city");
      const prevAddress = getValues("address");

      skipCityResetRef.current = location.state !== prevState;
      skipStateCityGeocodeRef.current =
        location.state !== prevState || location.city !== prevCity;
      skipAddressGeocodeRef.current = location.address !== prevAddress;
      hydratedStateCityRef.current = `${location.city}|${location.state}`;
      hydratedAddressRef.current = location.address.trim();

      setValue("state", location.state, {
        shouldValidate: true,
        shouldDirty: true,
      });

      setAvailableCities((prev) => {
        if (!location.city) return prev;
        return prev.includes(location.city) ? prev : [...prev, location.city];
      });

      setValue("city", location.city, {
        shouldValidate: true,
        shouldDirty: true,
      });
      setValue("address", location.address, {
        shouldValidate: true,
        shouldDirty: true,
      });
    },
    [setValue, getValues],
  );

  // Compute dirty status & build minimal changed-only FormData payload
  const onSubmit = async (data: EditRestaurantForm) => {
    if (!shopId || !loadedShop || isSubmitting) return;

    const initial = initialSnapshotRef.current;
    if (!initial) return;

    setSubmitError(null);
    setNoChangesMessage(null);

    const nextName = data.name.trim();
    const nextState = data.state.trim();
    const nextCity = data.city.trim();
    const nextAddress = data.address.trim();
    const nextDescription = data.description.trim();
    const nextTags = data.categoryTags.map((tag) => tag.trim());

    const formData = new FormData();
    let hasChanges = false;

    if (nextName !== initial.name) {
      formData.append("name", nextName);
      hasChanges = true;
    }

    if (nextState !== initial.state) {
      formData.append("state", nextState);
      hasChanges = true;
    }

    if (nextCity !== initial.city) {
      formData.append("city", nextCity);
      hasChanges = true;
    }

    if (nextAddress !== initial.address) {
      formData.append("address", nextAddress);
      hasChanges = true;
    }

    if (nextDescription !== initial.description && nextDescription.length > 0) {
      formData.append("description", nextDescription);
      hasChanges = true;
    }

    if (!areTagListsEqual(nextTags, initial.categoryTags)) {
      formData.append("categoryTags", JSON.stringify(nextTags));
      hasChanges = true;
    }

    if (hasLocationChanged) {
      formData.append("latitude", latitude.toString());
      formData.append("longitude", longitude.toString());
      hasChanges = true;
    }

    if (data.image instanceof File) {
      formData.append("image", data.image);
      hasChanges = true;
    }

    if (!hasChanges) {
      setNoChangesMessage(
        "No changes detected. Modify any field to save updates, or click Cancel to return.",
      );
      return;
    }

    try {
      const response = await editShop(shopId, formData);

      if (response?.shop) {
        dispatch(updateShop(response.shop as IShop));
      }

      navigate(`/owner/shop/${shopId}`);
    } catch (error) {
      if (axios.isAxiosError(error)) {
        setSubmitError(
          error.response?.data?.message ||
            "Unable to update restaurant. Please review your details and try again.",
        );
      } else {
        setSubmitError(
          "An unexpected error occurred while updating your restaurant.",
        );
      }
    }
  };

  const handleCancel = () => {
    if (isSubmitting) return;
    setSubmitError(null);
    setNoChangesMessage(null);
    if (loadedShop) {
      hydrateFromShop(loadedShop);
    }
    navigate(shopId ? `/owner/shop/${shopId}` : "/owner");
  };

  // Loading state while fetching selected restaurant
  if (isLoadingShop) {
    return (
      <div className="-m-4 min-h-[calc(100%+2rem)] bg-[#fbf8ff] text-[#1b1b21] sm:-m-6 sm:min-h-[calc(100%+3rem)] lg:-m-8 lg:min-h-[calc(100%+4rem)]">
        <div className="mx-auto w-full max-w-7xl animate-pulse space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          <div className="space-y-3">
            <div className="h-4 w-56 rounded bg-[#efecf5]" />
            <div className="h-9 w-72 rounded bg-[#efecf5]" />
            <div className="h-4 w-96 max-w-full rounded bg-[#efecf5]" />
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8">
            <div className="space-y-6 lg:col-span-8">
              <div className="h-96 rounded-2xl border border-[#e4e1ea] bg-white" />
              <div className="h-80 rounded-2xl border border-[#e4e1ea] bg-white" />
            </div>
            <div className="space-y-6 lg:col-span-4">
              <div className="h-80 rounded-2xl border border-[#e4e1ea] bg-white" />
              <div className="h-56 rounded-2xl border border-[#e4e1ea] bg-white" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Missing / Unauthorized / Error state
  if (loadError || !loadedShop) {
    return (
      <div className="-m-4 min-h-[calc(100%+2rem)] bg-[#fbf8ff] px-4 py-8 text-[#1b1b21] sm:-m-6 sm:min-h-[calc(100%+3rem)] sm:px-6 lg:-m-8 lg:min-h-[calc(100%+4rem)] lg:px-8">
        <div className="mx-auto max-w-3xl rounded-2xl border border-[#e4e1ea] bg-white p-10 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#ffdad6]/70 text-[#ba1a1a]">
            <Store className="h-7 w-7" />
          </div>
          <h1 className="mt-4 font-serif text-2xl font-semibold text-[#1b1b21]">
            Unable to Open Restaurant Editor
          </h1>
          <p className="mt-2 text-sm text-[#5b4139]">
            {loadError || "The requested restaurant could not be loaded."}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="rounded-xl bg-[#efecf5] px-5 py-2.5 text-sm font-semibold text-[#1b1b21] transition-colors hover:bg-[#eae7ef] cursor-pointer"
            >
              Try Again
            </button>
            <Link
              to="/owner"
              className="rounded-xl bg-[#ab2f00] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#d53e02]"
            >
              Back to My Shops
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const initial = initialSnapshotRef.current;
  const legacyTagsInSelection = categoryTags.filter(
    (tag) => !isPredefinedCategory(tag),
  );
  const hasLegacyCustomTags = legacyTagsInSelection.length > 0;
  const legacyDescriptionOptional = (initial?.description.length ?? 0) === 0;

  const previewRating = resolvePreviewRating();
  const previewDescription = resolvePreviewDescription(description);
  const previewCategories = resolvePreviewCategories(categoryTags);
  const previewDistance = resolvePreviewDistance();
  const previewDeliveryTime = resolvePreviewDeliveryTime();

  const errorCount = Object.keys(errors).length;
  const hasRequiredInputs = Boolean(
    name?.trim() &&
      state &&
      city &&
      address?.trim() &&
      (legacyDescriptionOptional || description?.trim()),
  );

  const hasPendingChanges = Boolean(
    initial &&
      (name.trim() !== initial.name ||
        state.trim() !== initial.state ||
        city.trim() !== initial.city ||
        address.trim() !== initial.address ||
        description.trim() !== initial.description ||
        !areTagListsEqual(categoryTags, initial.categoryTags) ||
        hasLocationChanged ||
        image instanceof File),
  );

  return (
    <div className="-m-4 min-h-[calc(100%+2rem)] bg-[#fbf8ff] text-[#1b1b21] sm:-m-6 sm:min-h-[calc(100%+3rem)] lg:-m-8 lg:min-h-[calc(100%+4rem)]">
      {/* Error Notification Banner */}
      {submitError && (
        <div
          role="alert"
          className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8"
        >
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[#ba1a1a]/20 bg-[#ffdad6] p-4 text-[#93000a] shadow-sm">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#ba1a1a]" />
              <div>
                <p className="text-sm font-semibold">
                  Unable to Update Restaurant
                </p>
                <p className="mt-0.5 text-xs text-[#93000a]/90">
                  {submitError}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSubmitError(null)}
              aria-label="Dismiss error"
              className="rounded-lg p-1 text-[#93000a] transition-colors hover:bg-[#ba1a1a]/10 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* No-Changes Info Banner */}
      {noChangesMessage && (
        <div
          role="status"
          className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8"
        >
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[#e4e1ea] bg-[#f5f2fb] p-4 text-[#1b1b21] shadow-sm">
            <div className="flex items-start gap-3">
              <Lightbulb className="mt-0.5 h-5 w-5 shrink-0 text-[#ab2f00]" />
              <p className="text-xs font-medium text-[#5b4139] sm:text-sm">
                {noChangesMessage}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNoChangesMessage(null)}
              aria-label="Dismiss notice"
              className="rounded-lg p-1 text-[#5b4139] transition-colors hover:bg-[#eae7ef] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Breadcrumbs & Editorial Page Header */}
        <header className="flex flex-col gap-2">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#5b4139]"
          >
            <Link
              to={`/owner/shop/${shopId}`}
              className="inline-flex items-center gap-1 transition-colors hover:text-[#ab2f00]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Shop</span>
            </Link>
            <span className="text-[#5b4139]/40">/</span>
            <Link
              to="/owner"
              className="transition-colors hover:text-[#ab2f00]"
            >
              My Shops
            </Link>
            <span className="text-[#5b4139]/40">/</span>
            <Link
              to={`/owner/shop/${shopId}`}
              className="max-w-[180px] truncate transition-colors hover:text-[#ab2f00]"
            >
              {loadedShop.name}
            </Link>
            <span className="text-[#5b4139]/40">/</span>
            <span className="font-semibold text-[#1b1b21]">
              Edit Restaurant
            </span>
          </nav>

          <div className="flex flex-col justify-between gap-2 pt-1 sm:flex-row sm:items-end">
            <div>
              <h1 className="font-serif text-2xl font-semibold tracking-tight text-[#1b1b21] sm:text-3xl">
                Edit Restaurant
              </h1>
              <p className="mt-1 text-sm text-[#5b4139]">
                Update your restaurant profile, dispatch pin, and storefront
                appearance.
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-[#5b4139]">
                Owner Route
              </span>
              <span className="font-mono text-xs font-semibold text-[#71547a]">
                /owner/shop/edit/{shopId}
              </span>
            </div>
          </div>
        </header>

        {/* Two-Column Responsive Grid */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
          {/* Left Column (8 cols): Edit Form */}
          <form
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-6 lg:col-span-8"
          >
            {/* SECTION 01: BASIC INFORMATION */}
            <section className="space-y-5 rounded-2xl border border-[#e4e1ea] bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#ffdbd1] text-xs font-bold text-[#ab2f00]">
                      1
                    </span>
                    <h2 className="text-lg font-semibold text-[#1b1b21]">
                      Basic Information
                    </h2>
                  </div>
                  <p className="mt-1 pl-9 text-xs text-[#5b4139] sm:text-sm">
                    Core establishment details and dispatch address.
                  </p>
                </div>
                <span className="rounded-md bg-[#efecf5] px-2.5 py-1 text-[11px] font-bold text-[#5b4139]">
                  Required Fields *
                </span>
              </div>

              {/* Restaurant Name */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="restaurant-name"
                    className="text-xs font-semibold text-[#1b1b21] sm:text-sm"
                  >
                    Restaurant Name <span className="text-[#ab2f00]">*</span>
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-[#5b4139]">
                    {name?.length || 0} / 100 characters
                  </span>
                </div>
                <input
                  id="restaurant-name"
                  type="text"
                  placeholder="Enter restaurant name"
                  maxLength={100}
                  {...register("name")}
                  className={`w-full rounded-xl border bg-[#f5f2fb] px-3.5 py-2.5 text-sm text-[#1b1b21] placeholder:text-[#5b4139]/50 transition-all focus:bg-white focus:outline-none focus:ring-2 ${
                    errors.name
                      ? "border-[#ba1a1a] focus:ring-[#ba1a1a]/30"
                      : "border-[#e4e1ea] focus:border-[#ab2f00] focus:ring-[#ab2f00]/30"
                  }`}
                />
                {errors.name && (
                  <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-[#ba1a1a]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{errors.name.message}</span>
                  </p>
                )}
                <p className="text-xs text-[#5b4139]">
                  Displayed on customer discovery cards, receipts, and courier
                  pickup tickets.
                </p>
              </div>

              {/* State & City */}
              <div className="space-y-1.5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {/* State */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="restaurant-state"
                      className="block text-xs font-semibold text-[#1b1b21] sm:text-sm"
                    >
                      State <span className="text-[#ab2f00]">*</span>
                    </label>
                    <div className="relative">
                      <select
                        id="restaurant-state"
                        {...register("state")}
                        className={`w-full appearance-none rounded-xl border bg-[#f5f2fb] px-3.5 py-2.5 pr-10 text-sm text-[#1b1b21] transition-all focus:bg-white focus:outline-none focus:ring-2 cursor-pointer ${
                          errors.state
                            ? "border-[#ba1a1a] focus:ring-[#ba1a1a]/30"
                            : "border-[#e4e1ea] focus:border-[#ab2f00] focus:ring-[#ab2f00]/30"
                        }`}
                      >
                        <option value="">Select state</option>
                        {availableStates.map((stateOption) => (
                          <option key={stateOption} value={stateOption}>
                            {stateOption}
                          </option>
                        ))}
                      </select>
                      <ChevronsUpDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5b4139]" />
                    </div>
                    {errors.state && (
                      <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-[#ba1a1a]">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{errors.state.message}</span>
                      </p>
                    )}
                  </div>

                  {/* City */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="restaurant-city"
                      className="block text-xs font-semibold text-[#1b1b21] sm:text-sm"
                    >
                      City <span className="text-[#ab2f00]">*</span>
                    </label>
                    <div className="relative">
                      <select
                        id="restaurant-city"
                        {...register("city")}
                        className={`w-full appearance-none rounded-xl border bg-[#f5f2fb] px-3.5 py-2.5 pr-10 text-sm text-[#1b1b21] transition-all focus:bg-white focus:outline-none focus:ring-2 cursor-pointer ${
                          errors.city
                            ? "border-[#ba1a1a] focus:ring-[#ba1a1a]/30"
                            : "border-[#e4e1ea] focus:border-[#ab2f00] focus:ring-[#ab2f00]/30"
                        }`}
                      >
                        <option value="">Select city</option>
                        {availableCities.map((cityOption) => (
                          <option key={cityOption} value={cityOption}>
                            {cityOption}
                          </option>
                        ))}
                      </select>
                      <ChevronsUpDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5b4139]" />
                    </div>
                    {errors.city && (
                      <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-[#ba1a1a]">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{errors.city.message}</span>
                      </p>
                    )}
                  </div>
                </div>
                <p className="text-xs text-[#5b4139]">
                  Select your operating state and city, or adjust using the map
                  pin below.
                </p>
              </div>

              {/* Address */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="restaurant-address"
                    className="text-xs font-semibold text-[#1b1b21] sm:text-sm"
                  >
                    Restaurant Address{" "}
                    <span className="text-[#ab2f00]">*</span>
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-[#5b4139]">
                    {address?.length || 0} / 300 characters
                  </span>
                </div>
                <textarea
                  id="restaurant-address"
                  {...register("address")}
                  placeholder="Enter complete address"
                  maxLength={300}
                  rows={3}
                  className={`w-full resize-none rounded-xl border bg-[#f5f2fb] px-3.5 py-2.5 text-sm text-[#1b1b21] placeholder:text-[#5b4139]/50 transition-all focus:bg-white focus:outline-none focus:ring-2 ${
                    errors.address
                      ? "border-[#ba1a1a] focus:ring-[#ba1a1a]/30"
                      : "border-[#e4e1ea] focus:border-[#ab2f00] focus:ring-[#ab2f00]/30"
                  }`}
                />
                {errors.address && (
                  <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-[#ba1a1a]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{errors.address.message}</span>
                  </p>
                )}
                <p className="text-xs text-[#5b4139]">
                  Include landmark, building name, or delivery bay for courier
                  pickup precision.
                </p>
              </div>

              {/* Restaurant Description */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="restaurant-description"
                    className="text-xs font-semibold text-[#1b1b21] sm:text-sm"
                  >
                    Restaurant Description{" "}
                    {legacyDescriptionOptional ? (
                      <span className="text-xs font-normal text-[#5b4139]">
                        (Optional for legacy profile)
                      </span>
                    ) : (
                      <span className="text-[#ab2f00]">*</span>
                    )}
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-[#5b4139]">
                    {description?.length || 0} / 500 characters
                  </span>
                </div>
                <textarea
                  id="restaurant-description"
                  {...register("description")}
                  placeholder="Describe your signature dishes, kitchen specialties, and dining style"
                  maxLength={500}
                  rows={3}
                  className={`w-full resize-none rounded-xl border bg-[#f5f2fb] px-3.5 py-2.5 text-sm text-[#1b1b21] placeholder:text-[#5b4139]/50 transition-all focus:bg-white focus:outline-none focus:ring-2 ${
                    errors.description
                      ? "border-[#ba1a1a] focus:ring-[#ba1a1a]/30"
                      : "border-[#e4e1ea] focus:border-[#ab2f00] focus:ring-[#ab2f00]/30"
                  }`}
                />
                {errors.description && (
                  <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-[#ba1a1a]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{errors.description.message}</span>
                  </p>
                )}
                <p className="text-xs text-[#5b4139]">
                  {legacyDescriptionOptional
                    ? "Leave blank to keep existing profile unchanged, or enter 10–500 characters to add a description."
                    : "Minimum 10 characters. Shown on your customer storefront card."}
                </p>
              </div>

              {/* Category Tags */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="restaurant-category-tags"
                    className="text-xs font-semibold text-[#1b1b21] sm:text-sm"
                  >
                    Category Tags{" "}
                    <span className="text-xs font-normal text-[#5b4139]">
                      (Optional)
                    </span>
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-[#5b4139]">
                    {categoryTags.length} / 3 tags
                  </span>
                </div>

                <div ref={categoryDropdownRef} className="relative">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5b4139]/70" />
                    <input
                      id="restaurant-category-tags"
                      type="text"
                      role="combobox"
                      aria-expanded={
                        isCategoryDropdownOpen && categoryTags.length < 3
                      }
                      aria-controls="restaurant-category-listbox"
                      aria-autocomplete="list"
                      value={categorySearch}
                      onFocus={() => {
                        if (categoryTags.length < 3) {
                          setIsCategoryDropdownOpen(true);
                        }
                      }}
                      onClick={() => {
                        if (categoryTags.length < 3) {
                          setIsCategoryDropdownOpen(true);
                        }
                      }}
                      onChange={(e) => {
                        setCategorySearch(e.target.value);
                        if (!isCategoryDropdownOpen && categoryTags.length < 3) {
                          setIsCategoryDropdownOpen(true);
                        }
                        if (categorySelectionError) {
                          setCategorySelectionError(null);
                        }
                      }}
                      onKeyDown={handleCategorySearchKeyDown}
                      disabled={categoryTags.length >= 3}
                      placeholder={
                        categoryTags.length >= 3
                          ? "Maximum 3 categories selected"
                          : "Search categories (e.g. North Indian, Pizza)"
                      }
                      className={`w-full rounded-xl border bg-[#f5f2fb] py-2.5 pl-10 pr-10 text-sm text-[#1b1b21] placeholder:text-[#5b4139]/50 transition-all focus:bg-white focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 ${
                        categorySelectionError || errors.categoryTags
                          ? "border-[#ba1a1a] focus:ring-[#ba1a1a]/30"
                          : "border-[#e4e1ea] focus:border-[#ab2f00] focus:ring-[#ab2f00]/30"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (categoryTags.length < 3) {
                          setIsCategoryDropdownOpen((prev) => !prev);
                        }
                      }}
                      disabled={categoryTags.length >= 3}
                      aria-label="Toggle category options"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#5b4139] transition-colors hover:bg-[#efecf5] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                    >
                      <ChevronDown
                        className={`h-4 w-4 transition-transform ${
                          isCategoryDropdownOpen && categoryTags.length < 3
                            ? "rotate-180"
                            : ""
                        }`}
                      />
                    </button>
                  </div>

                  {isCategoryDropdownOpen && categoryTags.length < 3 && (
                    <div
                      id="restaurant-category-listbox"
                      role="listbox"
                      aria-label="Predefined restaurant categories"
                      className="absolute z-20 mt-1.5 max-h-56 w-full overflow-y-auto rounded-xl border border-[#e4e1ea] bg-white p-1.5 shadow-lg"
                    >
                      {filteredCategories.length === 0 ? (
                        <p className="px-3 py-2.5 text-center text-xs font-medium text-[#5b4139]">
                          No matching categories found
                        </p>
                      ) : (
                        filteredCategories.map((category) => {
                          const isSelected = categoryTags.some(
                            (tag) =>
                              tag.toLowerCase() === category.toLowerCase(),
                          );
                          return (
                            <button
                              key={category}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              disabled={isSelected}
                              onClick={() => handleSelectCategory(category)}
                              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                                isSelected
                                  ? "cursor-not-allowed bg-[#f5f2fb] font-semibold text-[#ab2f00]"
                                  : "cursor-pointer text-[#1b1b21] hover:bg-[#f5f2fb]"
                              }`}
                            >
                              <span>{category}</span>
                              {isSelected && (
                                <Check className="h-4 w-4 shrink-0 text-[#ab2f00]" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                {categoryTags.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {categoryTags.map((tag) => {
                      const isLegacy = !isPredefinedCategory(tag);
                      return (
                        <span
                          key={tag}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                            isLegacy
                              ? "border-[#e4beb4] bg-[#fff5f2] text-[#ab2f00]"
                              : "border-[#e4e1ea] bg-[#f5f2fb] text-[#1b1b21]"
                          }`}
                        >
                          <span>{tag}</span>
                          {isLegacy && (
                            <span className="rounded bg-[#ffdbd1] px-1 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#ab2f00]">
                              Legacy
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveTag(tag)}
                            aria-label={`Remove ${tag}`}
                            className="rounded p-0.5 text-[#5b4139] transition-colors hover:bg-[#ffdbd1] hover:text-[#ab2f00] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {hasLegacyCustomTags && (
                  <p className="rounded-lg border border-[#e4beb4] bg-[#fff8f6] px-3 py-2 text-xs text-[#5b4139]">
                    This restaurant uses previously saved custom categories (
                    <span className="font-semibold text-[#1b1b21]">
                      {legacyTagsInSelection.join(", ")}
                    </span>
                    ). They remain preserved if unchanged; if you modify
                    categories, please remove or replace legacy tags with
                    predefined categories.
                  </p>
                )}

                {(categorySelectionError || errors.categoryTags) && (
                  <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-[#ba1a1a]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {categorySelectionError || errors.categoryTags?.message}
                    </span>
                  </p>
                )}

                <p className="text-xs text-[#5b4139]">
                  {categoryTags.length >= 3
                    ? "Maximum 3 categories selected. Remove a tag to choose another."
                    : "Search and select up to 3 predefined categories."}
                </p>
              </div>
            </section>

            {/* SECTION 02: RESTAURANT LOCATION & MAP */}
            <section className="space-y-4 rounded-2xl border border-[#e4e1ea] bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#ffdbd1] text-xs font-bold text-[#ab2f00]">
                      2
                    </span>
                    <h2 className="text-lg font-semibold text-[#1b1b21]">
                      Restaurant Location
                    </h2>
                  </div>
                  <p className="mt-1 pl-9 text-xs text-[#5b4139] sm:text-sm">
                    Pan the map to confirm your kitchen&apos;s exact dispatch
                    pin. Existing coordinates stay unchanged unless you move
                    them.
                  </p>
                </div>
                <div className="hidden items-center gap-1.5 rounded-full bg-[#ebfef0] px-3 py-1 text-[11px] font-bold text-[#1c6938] sm:inline-flex">
                  <span className="h-2 w-2 rounded-full bg-[#1c6938]" />
                  <span>
                    {hasLocationChanged
                      ? "Location Updated"
                      : hasSavedCoordinates
                        ? "Saved Pin Active"
                        : "Synced with Address"}
                  </span>
                </div>
              </div>

              {/* Interactive Leaflet Map + Read-Only Live Coordinate Badge */}
              <div className="relative overflow-hidden rounded-xl border border-[#e4e1ea]">
                <div className="pointer-events-none absolute bottom-3 left-3 z-[1001] flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 rounded-lg border border-[#e4e1ea] bg-white/95 px-3 py-1.5 shadow-sm backdrop-blur-md">
                  <LocateFixed className="h-3.5 w-3.5 shrink-0 text-[#ab2f00]" />
                  <span className="truncate font-mono text-[11px] font-semibold text-[#1b1b21]">
                    {city && state ? `${city}, ${state} · ` : ""}
                    {hasSavedCoordinates || hasLocationChanged
                      ? `${latitude.toFixed(4)}° N, ${longitude.toFixed(4)}° E`
                      : "No saved coordinates (pan map to set)"}
                  </span>
                </div>

                <LocationMap
                  latitude={latitude}
                  longitude={longitude}
                  onLocationChange={handleMapLocationChange}
                />
              </div>

              <div className="flex items-start gap-2.5 rounded-xl bg-[#efecf5] p-3 text-xs text-[#5b4139]">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[#ab2f00]" />
                <p>
                  <span className="font-semibold text-[#1b1b21]">Tip:</span>{" "}
                  Dragging the map pin reverse-geocodes your address; editing
                  your state, city, or address recenters the pin automatically.
                </p>
              </div>
            </section>

            {/* SECTION 03: RESTAURANT COVER IMAGE */}
            <section className="space-y-4 rounded-2xl border border-[#e4e1ea] bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-lg font-semibold text-[#1b1b21]">
                  03 — Restaurant Cover Image
                </h2>
                <span className="rounded-full bg-[#efecf5] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#5b4139]">
                  OPTIONAL
                </span>
              </div>
              <p className="-mt-2 text-xs text-[#5b4139] sm:text-sm">
                Keep your existing cover image or upload a replacement logo or
                storefront photo.
              </p>

              {/* Existing Saved Cover Image Summary (when no replacement is selected) */}
              {existingImageUrl && !image && (
                <div className="flex flex-col justify-between gap-4 rounded-xl bg-[#f5f2fb] p-4 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 items-center gap-4">
                    <div className="aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-lg bg-[#efecf5]">
                      <img
                        src={existingImageUrl}
                        alt={loadedShop.name}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="truncate text-xs font-semibold text-[#1b1b21] sm:text-sm">
                        Current cover image
                      </p>
                      <p className="flex items-center gap-1 text-[11px] font-semibold text-[#1c6938]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>Preserved unless replaced below</span>
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="shrink-0 rounded-lg bg-[#efecf5] px-4 py-2 text-xs font-semibold text-[#1b1b21] transition-colors hover:bg-[#eae7ef] cursor-pointer"
                  >
                    Replace Image
                  </button>
                </div>
              )}

              {/* Hidden file input */}
              <input
                type="file"
                accept="image/png,image/jpeg,image/jpg"
                ref={fileInputRef}
                onChange={handleImageChange}
                className="hidden"
              />

              {/* Interactive Click + Drag-and-Drop Zone */}
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-colors sm:p-8 ${
                  isDragging
                    ? "border-[#ab2f00] bg-[#ffdbd1]/40"
                    : "border-[#e4beb4] bg-[#f5f2fb] hover:bg-[#efecf5]"
                }`}
              >
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#ab2f00] shadow-xs transition-transform group-hover:scale-105">
                  <UploadCloud className="h-6 w-6" />
                </div>
                <p className="text-sm font-semibold text-[#1b1b21]">
                  {isDragging
                    ? "Drop your replacement restaurant image here"
                    : existingImageUrl
                      ? "Drag & drop a replacement image here"
                      : "Drag & drop your restaurant image here"}
                </p>
                <p className="mt-1 text-xs text-[#5b4139]">
                  or browse files from your device
                </p>
                <span className="mt-4 inline-flex items-center justify-center rounded-lg bg-[#ab2f00] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#d53e02]">
                  {existingImageUrl ? "Choose Replacement Image" : "Choose Image"}
                </span>
                <p className="mt-3 text-xs text-[#5b4139]">
                  PNG, JPG or JPEG · Maximum 5 MB · Recommended 4:3 (1200 × 900
                  px)
                </p>
              </div>

              {errors.image && (
                <p className="flex items-center gap-1.5 text-xs font-medium text-[#ba1a1a]">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{errors.image.message}</span>
                </p>
              )}

              {/* Replacement File Summary Row */}
              {image && (
                <div className="flex flex-col justify-between gap-4 rounded-xl bg-[#f5f2fb] p-4 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 items-center gap-4">
                    <div className="aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-lg bg-[#efecf5]">
                      <img
                        src={previewUrl}
                        alt={image.name}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="truncate text-xs font-semibold text-[#1b1b21] sm:text-sm">
                        {image.name}
                      </p>
                      <p className="text-xs text-[#5b4139]">
                        {formatFileSize(image.size)}
                      </p>
                      <p className="flex items-center gap-1 text-[11px] font-semibold text-[#1c6938]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>New replacement image selected</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-lg bg-[#efecf5] px-4 py-2 text-xs font-semibold text-[#1b1b21] transition-colors hover:bg-[#eae7ef] cursor-pointer"
                    >
                      Change Image
                    </button>
                    <button
                      type="button"
                      onClick={handleDiscardNewImage}
                      className="rounded-lg bg-[#ffdad6]/70 px-4 py-2 text-xs font-semibold text-[#93000a] transition-colors hover:bg-[#ffdad6] cursor-pointer"
                    >
                      {existingImageUrl ? "Keep Existing" : "Remove"}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* FORM ACTION BAR */}
            <div className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-[#e4e1ea] bg-white p-5 shadow-sm sm:flex-row sm:p-6">
              <div className="flex w-full items-center gap-2.5 sm:w-auto">
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                    errorCount > 0
                      ? "bg-[#ba1a1a]"
                      : hasPendingChanges && hasRequiredInputs
                        ? "bg-[#1c6938]"
                        : "bg-[#71547a]"
                  }`}
                />
                <span
                  className={`text-xs font-semibold ${
                    errorCount > 0 ? "text-[#ba1a1a]" : "text-[#1b1b21]"
                  }`}
                >
                  {errorCount > 0
                    ? `${errorCount} field${errorCount === 1 ? "" : "s"} need correction before saving.`
                    : hasPendingChanges
                      ? "Unsaved changes ready to save."
                      : hasRequiredInputs
                        ? "All saved details loaded. Make any edit to update."
                        : "Please fill out mandatory restaurant info."}
                </span>
              </div>

              <div className="flex w-full items-center justify-end gap-3 sm:w-auto">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isSubmitting}
                  className="w-full rounded-xl bg-[#efecf5] px-5 py-2.5 text-center text-sm font-semibold text-[#1b1b21] transition-colors hover:bg-[#eae7ef] disabled:opacity-60 sm:w-auto cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#ab2f00] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#d53e02] disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Changes</span>
                  )}
                </button>
              </div>
            </div>
          </form>

          {/* Right Column (4 cols): Customer Storefront Preview, TipsCard & Support */}
          <aside className="space-y-6 lg:col-span-4">
            {/* CARD A: CUSTOMER-FACING STOREFRONT LIVE PREVIEW */}
            <div className="space-y-4 rounded-[12px] bg-white p-5 shadow-sm">
              <div className="space-y-1">
                <h2 className="text-[11px] font-bold uppercase leading-[14px] tracking-[0.02em] text-[#5b4139]">
                  HOW CUSTOMERS SEE YOUR RESTAURANT
                </h2>
                <p className="text-[12px] leading-[16px] text-[#5b4139]">
                  Live preview of your Zest discovery card. Rating, distance,
                  and ETA shown are preview placeholders.
                </p>
              </div>

              <div className="flex flex-col overflow-hidden rounded-[24px] border border-[#f3e8ff] bg-[#ffffff] shadow-sm">
                <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden bg-[#faf5ff]">
                  <img
                    src={previewUrl}
                    alt={name?.trim() || "Live storefront cover banner"}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute left-3 top-3 rounded-full border border-[#f3e8ff] bg-white/95 px-2.5 py-1 shadow-sm">
                    <span className="text-[11px] font-bold text-[#6d28d9]">
                      {previewRating} ★
                    </span>
                  </div>
                </div>
                <div className="p-5">
                  <h3 className="truncate text-[17px] font-bold leading-[25.5px] text-[#0f172a]">
                    {name?.trim() || "Untitled Restaurant"}
                  </h3>
                  <p className="mt-1.5 line-clamp-2 text-[12px] leading-[18px] text-[#64748b]">
                    {previewDescription}
                  </p>
                  {previewCategories.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {previewCategories.map((category) => (
                        <span
                          key={category}
                          className="rounded-[6px] bg-[#f3f4f6] px-2 py-0.5 text-[10px] font-semibold text-[#6b7280]"
                        >
                          {category}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-[12px] text-[#64748b]">
                    <div className="flex items-center gap-1">
                      <Navigation className="h-[15px] w-[15px] shrink-0 text-[#6d28d9]" />
                      <span>{previewDistance}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Clock className="h-[15px] w-[15px] shrink-0 text-[#6d28d9]" />
                      <span>{previewDeliveryTime}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* CARD B: TIPS FOR SUCCESS */}
            <TipsCard />

            {/* CARD C: ONBOARDING SUPPORT HOTLINE */}
            <div className="flex items-center gap-3 rounded-2xl border border-[#e4e1ea] bg-[#f5d1fe]/30 p-4">
              <Headphones className="h-5 w-5 shrink-0 text-[#71547a]" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#1b1b21] sm:text-sm">
                  Need onboarding assistance?
                </p>
                <p className="mt-0.5 text-xs text-[#5b4139]">
                  Call your dedicated account specialist Vikram at
                  1800-ZEST-PARTNER.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};

export default EditRestaurant;
