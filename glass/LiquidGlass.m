// Puts iOS 26 Liquid Glass inside any view whose accessibilityIdentifier
// (React Native testID) is "liquid-glass:<cornerRadius>".
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import <objc/message.h>

static NSString *const kPrefix = @"liquid-glass:";
static const void *kGlassKey = &kGlassKey;
static void (*origSetIdentifier)(id, SEL, NSString *);

static void roundCorners(UIView *view, CGFloat radius) {
    Class radiusClass = NSClassFromString(@"UICornerRadius");
    Class configClass = NSClassFromString(@"UICornerConfiguration");
    SEL setter = NSSelectorFromString(@"setCornerConfiguration:");
    if (radiusClass && configClass && [view respondsToSelector:setter]) {
        id corner = ((id (*)(id, SEL, CGFloat))objc_msgSend)(radiusClass, NSSelectorFromString(@"fixedRadius:"), radius);
        id config = ((id (*)(id, SEL, id))objc_msgSend)(configClass, NSSelectorFromString(@"configurationWithRadius:"), corner);
        ((void (*)(id, SEL, id))objc_msgSend)(view, setter, config);
    } else {
        view.layer.cornerRadius = radius;
        view.clipsToBounds = YES;
    }
}

static void updateGlass(UIView *host, NSString *identifier) {
    Class glassClass = NSClassFromString(@"UIGlassEffect"); // nil before iOS 26
    UIVisualEffectView *glass = objc_getAssociatedObject(host, kGlassKey);

    // React Native reuses views, so remove the glass when the view gets another job.
    if (!glassClass || ![identifier hasPrefix:kPrefix]) {
        [glass removeFromSuperview];
        objc_setAssociatedObject(host, kGlassKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        return;
    }

    if (!glass) {
        glass = [[UIVisualEffectView alloc] initWithEffect:[[glassClass alloc] init]];
        glass.userInteractionEnabled = NO;
        glass.overrideUserInterfaceStyle = UIUserInterfaceStyleDark;
        glass.translatesAutoresizingMaskIntoConstraints = NO;
        [host insertSubview:glass atIndex:0];
        [NSLayoutConstraint activateConstraints:@[
            [glass.topAnchor constraintEqualToAnchor:host.topAnchor],
            [glass.bottomAnchor constraintEqualToAnchor:host.bottomAnchor],
            [glass.leadingAnchor constraintEqualToAnchor:host.leadingAnchor],
            [glass.trailingAnchor constraintEqualToAnchor:host.trailingAnchor],
        ]];
        objc_setAssociatedObject(host, kGlassKey, glass, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    roundCorners(glass, [[identifier substringFromIndex:kPrefix.length] doubleValue]);
}

static void newSetIdentifier(UIView *self, SEL _cmd, NSString *identifier) {
    origSetIdentifier(self, _cmd, identifier);
    if ([NSThread isMainThread]) updateGlass(self, identifier);
}

__attribute__((constructor)) static void install(void) {
    SEL sel = @selector(setAccessibilityIdentifier:);
    Method method = class_getInstanceMethod(UIView.class, sel);
    if (!method) return;
    origSetIdentifier = (void (*)(id, SEL, NSString *))method_getImplementation(method);
    // Override on UIView only, even if the method is inherited from a superclass.
    if (!class_addMethod(UIView.class, sel, (IMP)newSetIdentifier, method_getTypeEncoding(method))) {
        method_setImplementation(method, (IMP)newSetIdentifier);
    }
}
